import { ApiError, type Filter } from "@/lib/api";
import { useRemote } from "@/lib/data";
import { state } from "@/lib/state";
import { openPanel } from "@/workspace/dock";

export type Side = "white" | "black";
export type Speed = "classical" | "rapid" | "blitz" | "bullet";
export type Outcome = "win" | "draw" | "loss" | "open";
export type Versus = "stronger" | "equal" | "weaker";

export interface Suggestion {
  name: string;
  games: number;
  elo: number | null;
}
export interface Tally {
  games: number;
  win: number;
  draw: number;
  loss: number;
  /** Finished games with both ratings; `expected`, `gain` and `performance` refer to these. */
  rated: number;
  expected: number | null;
  gain: number | null;
  performance: number | null;
}
export interface Line extends Tally {
  san: string;
  uci: string;
  fen: string;
  name: string | null;
  eco: string | null;
  children: Line[];
}
export interface RatingPoint {
  date: string;
  elo: number;
  games: number;
}
export interface RatingLine {
  speed: Speed;
  peak: { elo: number; date: string };
  points: RatingPoint[];
}
export interface PlayerGame {
  id: number;
  white: boolean;
  opponent: string;
  elo: number | null;
  opponentElo: number | null;
  outcome: Outcome;
  date: string;
  event: string;
  plies: number;
  opening: string | null;
}
export interface Length extends Tally {
  from: number;
  to: number | null;
}
export interface Profile extends Record<Versus, Tally> {
  name: string;
  first: string;
  last: string;
  /** Start of the chosen period, if there is one. */
  from: string | null;
  ratings: RatingLine[];
  total: Tally;
  white: Tally;
  black: Tally;
  lengths: Length[];
  averageMoves: number | null;
  opponents: (Tally & Suggestion)[];
  opponentCount: number;
  form: PlayerGame[];
  whiteOpenings: Line[];
  blackOpenings: Line[];
}

async function get<T>(path: string, values: Record<string, string | number | undefined>, signal?: AbortSignal): Promise<T> {
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(values)) if (v !== undefined) query.set(k, String(v));
  const response = await fetch(`/api/players${path}?${query}`, { signal });
  const body = (await response.json().catch(() => null)) as T | { error: string } | null;
  if (!response.ok) throw new ApiError(body && typeof body === "object" && "error" in body ? body.error : response.statusText);
  return body as T;
}

/** Reference databases never change, so they need no reload. */
function useRevisionOf(source: string | undefined) {
  const revision = state.use((s) => s.revision);
  return source === "mine" ? revision : 0;
}

export function usePlayers(source: string | undefined, q: string, options: { minElo?: number; limit?: number } = {}) {
  const revision = useRevisionOf(source);
  const key = source ? JSON.stringify([source, q, options, revision]) : null;
  return useRemote(key, (signal) => get<Suggestion[]>("", { source, q, ...options }, signal));
}

export function useProfile(source: string | undefined, name: string | undefined, months: number) {
  const revision = useRevisionOf(source);
  const key = source && name ? JSON.stringify([source, name, months, revision]) : null;
  return useRemote(key, (signal) => get<Profile>("/profile", { source, name, months }, signal));
}

export function useGames(source: string, name: string, which: { opponent?: string; versus?: Versus; from?: string } | null) {
  const revision = useRevisionOf(source);
  const key = which ? JSON.stringify([source, name, which, revision]) : null;
  return useRemote(key, (signal) => get<PlayerGame[]>("/games", { source, name, ...which }, signal));
}

/** What a panel section needs to know to open games. */
export interface Scope {
  source: string;
  name: string;
  from?: string;
}

export function showGames({ source, name, from }: Scope, filter: Filter = {}) {
  state.set({ selection: { source, filter: { player: `"${name}"`, ...(from ? { from } : {}), ...filter } } });
  openPanel("games");
}

/** Share of points; unfinished games do not count. */
export function scoreOf(t: Pick<Tally, "win" | "draw" | "loss">): number | null {
  const n = t.win + t.draw + t.loss;
  return n ? (t.win + t.draw / 2) / n : null;
}

/** "3½" for 3 wins and a draw. */
export function pointsOf(win: number, draw: number): string {
  const whole = win + Math.floor(draw / 2);
  return draw % 2 ? `${whole || ""}½` : String(whole);
}

/** "1.e4", "1…c5": `ply` counts from 1. */
export const moveNumber = (ply: number) => `${Math.ceil(ply / 2)}${ply % 2 ? "." : "…"}`;

/** Movetext of a line from the start position, as PGN. */
export const movetext = (sans: string[]) => sans.map((san, i) => (i % 2 ? san : `${i / 2 + 1}. ${san}`)).join(" ");

/** Drops the family name when the row above already says it: "Sicilian Defense: Najdorf Variation" → "Najdorf Variation". */
export function shortName(name: string | null, above: string | null): string | null {
  if (!name || name === above) return null;
  const family = above?.split(":")[0];
  return family && name.startsWith(`${family}: `) ? name.slice(family.length + 2) : name;
}

/** The moves most often played from here on, as long as enough games follow them. */
export function mainLine(start: Line, plies = 12): Line[] {
  const out = [start];
  const enough = Math.max(2, start.games * 0.12);
  for (let next = start.children[0]; next && next.games >= enough && out.length < plies; next = next.children[0]) out.push(next);
  return out;
}

/** Few games deviate by chance; a single one by about 0.4 points. Smaller differences than this say nothing. */
export const telling = (t: Tally) => t.rated >= 5 && Math.abs(t.gain ?? 0) * Math.sqrt(t.rated) >= 0.3;

/** The position without the move counters, which differ between move orders. */
const place = (fen: string) => fen.split(" ").slice(0, 4).join(" ");

export interface Spot {
  line: Line;
  sans: string[];
  name: string | null;
}

/**
 * Lines in which the player does clearly better or worse than the ratings predict. Only positions after the player's
 * own move count, and of several positions in one line only the most telling one stays.
 */
export function spots(tree: Line[], side: Side, direction: 1 | -1, limit = 4): Spot[] {
  const found: (Spot & { weight: number })[] = [];
  const visit = (line: Line, sans: string[], above: string | null) => {
    const path = [...sans, line.san];
    const name = line.name ?? above;
    const own = path.length % 2 === (side === "white" ? 1 : 0);
    const gain = (line.gain ?? 0) * direction;
    if (own && path.length > 1 && gain > 0 && telling(line)) found.push({ line, sans: path, name, weight: gain * Math.sqrt(line.rated) });
    for (const child of line.children) visit(child, path, name);
  };
  for (const line of tree) visit(line, [], null);
  found.sort((a, b) => b.weight - a.weight);
  const out: Spot[] = [];
  const within = (a: string[], b: string[]) => a.every((san, i) => b[i] === san);
  for (const { weight: _, ...spot } of found) {
    if (out.length === limit) break;
    if (!out.some((o) => place(o.line.fen) === place(spot.line.fen) || within(o.sans, spot.sans) || within(spot.sans, o.sans))) out.push(spot);
  }
  return out;
}

export interface Meeting {
  sans: string[];
  fen: string;
  name: string | null;
  /** Probability that a game between the two goes this way. */
  share: number;
  /** How the two score here, each with their own colour. */
  white: Tally;
  black: Tally;
}

/** Combines what one player opens with as White and how the other answers as Black. */
export function meetings(white: Line[], black: Line[], plies = 4, limit = 5): Meeting[] {
  const out: Meeting[] = [];
  const visit = (ours: Line[], theirs: Line[], sans: string[], share: number, name: string | null) => {
    const deciding = sans.length % 2 ? theirs : ours;
    const other = sans.length % 2 ? ours : theirs;
    const total = deciding.reduce((n, l) => n + l.games, 0);
    for (const line of deciding) {
      const same = other.find((l) => l.uci === line.uci);
      if (!same) continue;
      const [w, b] = sans.length % 2 ? [same, line] : [line, same];
      const next = { sans: [...sans, line.san], fen: line.fen, name: line.name ?? name, share: (share * line.games) / total, white: w, black: b };
      if (next.sans.length === plies) out.push(next);
      else visit(w.children, b.children, next.sans, next.share, next.name);
    }
  };
  visit(white, black, [], 1, null);
  out.sort((a, b) => b.share - a.share);
  // Two move orders into one position are one opening.
  return out.filter((m, i) => out.findIndex((x) => place(x.fen) === place(m.fen)) === i).slice(0, limit);
}

/** Round axis values that enclose the data. */
export function ticks(min: number, max: number, count = 4): number[] {
  const raw = Math.max(max - min, 8) / count;
  const step = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((s) => s >= raw) ?? 1000;
  const start = Math.floor(min / step) * step;
  const out = [start];
  while ((out.at(-1) as number) < max || out.length < 3) out.push((out.at(-1) as number) + step);
  return out;
}

/** Classical chess leads as soon as it is more than a side note, otherwise the most played kind. */
export function leading(lines: RatingLine[]): Speed | undefined {
  const games = (l: RatingLine) => l.points.reduce((n, p) => n + p.games, 0);
  const total = lines.reduce((n, l) => n + games(l), 0);
  const classical = lines.find((l) => l.speed === "classical");
  if (classical && games(classical) >= total * 0.2) return "classical";
  return [...lines].sort((a, b) => games(b) - games(a))[0]?.speed;
}

/** Days since 1970; unknown months and days count as the first. */
export function dayNumber(iso: string): number {
  const [y = 1970, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1) / 86_400_000;
}
