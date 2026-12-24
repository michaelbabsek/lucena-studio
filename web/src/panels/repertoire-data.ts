import { ApiError, type MoveStat } from "@/lib/api";

export type Side = "white" | "black";
export type Reason = "missing" | "undecided" | "weak" | "offbeat" | "strayed";
export const REASONS: readonly Reason[] = ["missing", "undecided", "weak", "offbeat", "strayed"];

export interface Move {
  san: string;
  uci: string;
}
interface Opening {
  eco: string;
  name: string;
}
export interface Gap {
  fen: string;
  line: Move[];
  reason: Reason;
  /** Chance that the position comes up, 0 to 1. */
  reach: number;
  importance: number;
  /** Share of the last move in the reference, 0 to 1. */
  share: number;
  referenceGames: number;
  games: number;
  score: number | null;
  expected: number | null;
  moves: (Move & { games: number; score: number | null })[];
  answer: Move | null;
  adopted: boolean;
  strayed: [games: number, strayed: number];
  opening: Opening | null;
}
export interface Variant {
  line: Move[];
  opening: Opening | null;
  reach: number;
  coverage: number;
}
export interface Report {
  games: number;
  score: number | null;
  coverage: number;
  variants: Variant[];
  gaps: Gap[];
  habits: number;
}
export interface Answer {
  fen: string;
  line: Move[];
  answer: Move | null;
  adopted: boolean;
  opening: Opening | null;
}
export interface Query {
  source: string;
  player: string;
  color: Side;
  collection?: number;
  reference: string;
  depth: number;
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(`/api/repertoire${path}`, init);
  if (response.ok) return response;
  const body: unknown = await response.json().catch(() => null);
  throw new ApiError(body && typeof body === "object" && "error" in body ? String(body.error) : response.statusText);
}
const json = async <T>(path: string, init?: RequestInit) => (await (await request(path, init)).json()) as T;
const send = (method: string, value: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
const search = (values: object) => new URLSearchParams(Object.entries(values).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])));

export const repertoire = {
  gaps: (query: Query, signal: AbortSignal) => json<Report>(`/gaps?${search(query)}`, { signal }),
  players: (source: string, text: string, signal: AbortSignal) => json<{ name: string; games: number }[]>(`/players?${search({ source, search: text })}`, { signal }),
  answers: (color: Side, signal: AbortSignal) => json<Answer[]>(`?${search({ color })}`, { signal }),
  save: (line: Move[], answer: Move | null, adopted = false) => request("", send("PUT", { line: line.map((m) => m.uci), answer: answer?.uci ?? null, adopted })),
  remove: (fen: string) => request(`?${search({ fen })}`, { method: "DELETE" }),
  adopt: (query: Query) => json<{ changed: number }>("/adopt", send("POST", query)),
  unadopt: (color: Side) => json<{ changed: number }>(`/adopt?${search({ color })}`, { method: "DELETE" }),
  pgn: async (color: Side) => (await request(`/pgn?${search({ color })}`)).text(),
};

/** "3." before a move of White, "3…" before a move of Black that stands alone. */
export const moveLabel = (ply: number, alone: boolean) => (ply % 2 === 0 ? `${ply / 2 + 1}.` : alone ? `${(ply + 1) / 2}…` : "");

/** The line as PGN, so that the board also has the moves that lead to the position. */
export function linePgn(line: Move[], answer?: Move | null): string {
  return `[Event "Repertoire"]\n[Result "*"]\n\n${[...line, ...(answer ? [answer] : [])].map((m, i) => `${moveLabel(i, i === 0)}${m.san}`).join(" ")} *\n`;
}

export interface Candidate extends Move {
  /** Reference games by result: White, draw, Black. */
  results: [number, number, number];
  total: number;
  share: number;
  /** Points of the player's colour in the reference, 0 to 1. */
  points: number | null;
  own: number;
}

/** The most common reference moves, followed by own moves that are not among them. */
export function candidates(reference: MoveStat[], own: Gap["moves"], side: Side, max = 6): Candidate[] {
  const all = reference.reduce((n, m) => n + m.white + m.draws + m.black, 0);
  const played = new Map(own.map((m) => [m.uci, m.games]));
  const list = reference.map((m): Candidate => {
    const total = m.white + m.draws + m.black;
    const white = (m.white + m.draws / 2) / total;
    return {
      san: m.san,
      uci: m.uci,
      results: [m.white, m.draws, m.black],
      total,
      share: total / all,
      points: total ? (side === "white" ? white : 1 - white) : null,
      own: played.get(m.uci) ?? 0,
    };
  });
  const known = new Set(list.map((m) => m.uci));
  const extra = own.filter((m) => !known.has(m.uci)).map((m): Candidate => ({ san: m.san, uci: m.uci, results: [0, 0, 0], total: 0, share: 0, points: null, own: m.games }));
  return [...list.slice(0, max), ...list.slice(max).filter((m) => m.own > 0), ...extra];
}

/** Games from which on the own move is a choice and not chance. */
const MANY = 10;
/** The server gives a rare own move at most this much weight if the common moves do not score better in the reference. */
const HARMLESS = 0.15;

/** A rare move that the user often plays with good results is an opening of his own, not a gap. */
export function worthwhile(gap: Gap): boolean {
  if (gap.reason !== "offbeat" || (gap.moves[0]?.games ?? 0) < MANY) return true;
  const good = gap.score !== null && gap.score >= (gap.expected ?? 0.5) - 0.05;
  return !good || gap.importance > gap.reach * HARMLESS + 1e-9;
}

/**
 * What to suggest first: the user's usual move if it scores no worse in the reference than the most common other one.
 * Where the reference says too little, the own move stands unless it is the problem.
 */
export function suggestion(gap: Gap, list: Candidate[]): Move | undefined {
  if (gap.reason === "strayed" && gap.answer) return gap.answer;
  const own = gap.moves[0];
  if (!own) return list[0];
  const known = list.find((m) => m.uci === own.uci);
  const other = list.find((m) => m.uci !== own.uci);
  const percent = (m: Candidate) => Math.round((m.points ?? 0) * 100);
  const holds = !!known && known.total >= 20 && (!other || percent(known) >= percent(other));
  return holds || gap.reason === "missing" || gap.reason === "undecided" ? own : list[0];
}

const MARK = "\u0001";
export const slot = (name: string) => `${MARK}${name}${MARK}`;
/** Splits a translated text at the slots, so that moves can be shown with figurines: odd entries are slot names. */
export const splitSlots = (text: string) => text.split(MARK);

/** The names in a text with semicolons. */
export const namesOf = (text: string) => [...new Set(text.split(";").map((n) => n.trim()))].filter(Boolean);

/** Adds a name to the ones that are typed. An unfinished last one was the search that led to it. */
export const withName = (text: string, name: string, searching: boolean) => `${[...new Set([...namesOf(searching ? text.replace(/[^;]*$/, "") : text), name])].join("; ")}; `;

/** "Carlsen, Magnus; DrNykterstein" is "Carlsen" in a sentence. */
export const shortName = (player: string) => player.split(/[;,]/)[0]?.trim() || player;

/** Whole percent, but never "0" for something that does happen. */
export const percentText = (value: number, format: (n: number) => string) => {
  const n = value * 100;
  return n > 0 && n < 1 ? "< 1" : format(Math.round(n));
};
