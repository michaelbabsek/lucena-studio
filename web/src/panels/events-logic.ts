import type { EventKind, EventSummary, Pairing, Round, Standing } from "./events-data";

export type EventSort = "date" | "name" | "games" | "players" | "elo";
export interface EventFilter {
  text: string;
  minElo: number;
  kind: EventKind | "engines" | "";
  /** Start of the end date, such as "2026-05" or "1851". */
  period: string;
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Every word has to appear in the name of the tournament or of one of its strongest players. */
export function filterEvents(events: EventSummary[], filter: EventFilter): EventSummary[] {
  const words = plain(filter.text).split(/\s+/).filter(Boolean);
  return events.filter((e) => {
    if (filter.period && !e.to.startsWith(filter.period)) return false;
    if (filter.minElo && (e.averageElo ?? 0) < filter.minElo) return false;
    if (filter.kind === "engines" ? !e.engines : filter.kind && e.kind !== filter.kind) return false;
    if (!words.length) return true;
    const text = plain([e.name, ...e.top.map((p) => p.name)].join(" "));
    return words.every((w) => text.includes(w));
  });
}

export function sortEvents(events: EventSummary[], sort: EventSort, descending: boolean): EventSummary[] {
  const value = (e: EventSummary) => (sort === "date" ? e.to : sort === "elo" ? (e.averageElo ?? 0) : e[sort]);
  const direction = descending ? -1 : 1;
  return [...events].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    const order = typeof x === "string" ? x.localeCompare(String(y)) : x - Number(y);
    return order * direction || b.games - a.games || a.name.localeCompare(b.name);
  });
}

export interface Period {
  id: string;
  count: number;
}

/** Bars for the time line: months, or years when the events are spread over a longer time. */
export function periods(events: EventSummary[]): Period[] {
  const months = events.map((e) => e.to.slice(0, 7)).filter((m) => /^\d{4}-\d\d$/.test(m)).sort();
  const [first, last] = [months[0], months.at(-1)];
  if (!first || !last) return [];
  const index = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5)) - 1;
  const span = index(last) - index(first) + 1;
  const ids =
    span <= 18
      ? Array.from({ length: span }, (_, i) => index(first) + i).map((i) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`)
      : [...new Set(events.map((e) => e.to.slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))].sort();
  return ids.length > 1 ? ids.map((id) => ({ id, count: events.filter((e) => e.to.startsWith(id)).length })) : [];
}

export const isPlayed = (result: string) => ["1-0", "0-1", "1/2-1/2"].includes(result);

/** Result from the view of one side: "1", "½", "0", or "*" for an unfinished game. */
export function scoreOf(result: string, white: boolean): string {
  if (result === "1/2-1/2") return "½";
  if (result === "1-0") return white ? "1" : "0";
  if (result === "0-1") return white ? "0" : "1";
  return "*";
}
const value = (score: string) => (score === "½" ? 0.5 : Number(score === "1"));

/** 6.5 becomes "6½". */
export const points = (n: number) => (n % 1 ? `${Math.floor(n) || ""}½` : String(n));

export interface Seat {
  game: Pairing;
  round: Round;
  white: boolean;
  opponent: number;
  score: string;
}

/** The games of every player in order of the rounds. */
export function seats(players: number, rounds: Round[]): Seat[][] {
  const out: Seat[][] = Array.from({ length: players }, () => []);
  for (const round of rounds)
    for (const game of round.games) {
      out[game.white]?.push({ game, round, white: true, opponent: game.black, score: scoreOf(game.result, true) });
      out[game.black]?.push({ game, round, white: false, opponent: game.white, score: scoreOf(game.result, false) });
    }
  return out;
}

export interface Column {
  /** Null for a round of which no game is known. */
  round: Round | null;
  label: string;
}

/** One column per counted round. Numbered rounds without any game stay visible as gaps. */
export function columns(rounds: Round[], expected: number): Column[] {
  const main = rounds.filter((r) => !r.extra);
  if (!main.length || main.some((r) => r.number === null)) return main.map((round, i) => ({ round, label: String(i + 1) }));
  const byNumber = new Map(main.map((r) => [r.number, r]));
  return Array.from({ length: expected }, (_, i) => ({ round: byNumber.get(i + 1) ?? null, label: String(i + 1) }));
}

export interface Duel {
  /** Positions in the standings; the winner comes first. */
  players: [number, number];
  score: [number, number];
  games: Seat[];
}
export interface Stage {
  name: string;
  duels: Duel[];
}

/** "Quarterfinals · Game 2" and "Quarterfinals Tiebreak" both belong to "Quarterfinals". */
export function stageName(round: string): string {
  const name = round.replace(/[\s·|,:-]*\b(?:(?:rapid|blitz|classical|fast classic)\s+)?(?:game|partie|partij|leg|tie-?breaks?|armageddon|rapid|blitz)\b.*$/i, "").trim();
  return name;
}

/** Knockouts and matches: all games of two players within one stage make one score. */
export function stages(rounds: Round[]): Stage[] {
  const found = new Map<string, Map<string, Duel>>();
  for (const round of rounds) {
    const name = stageName(round.name);
    const duels = found.get(name) ?? new Map<string, Duel>();
    found.set(name, duels);
    for (const game of round.games) {
      const [a, b] = [Math.min(game.white, game.black), Math.max(game.white, game.black)];
      const duel = duels.get(`${a} ${b}`) ?? { players: [a, b], score: [0, 0], games: [] };
      duels.set(`${a} ${b}`, duel);
      const white = game.white === a;
      const score = scoreOf(game.result, white);
      duel.games.push({ game, round, white, opponent: b, score });
      if (isPlayed(game.result)) {
        duel.score[0] += value(score);
        duel.score[1] += 1 - value(score);
      }
    }
  }
  return [...found].map(([name, duels]) => ({
    name,
    duels: [...duels.values()].map((d) => (d.score[1] > d.score[0] ? flip(d) : d)),
  }));
}

const OPPOSITE: Record<string, string> = { "1": "0", "0": "1" };
const flip = (d: Duel): Duel => ({
  players: [d.players[1], d.players[0]],
  score: [d.score[1], d.score[0]],
  games: d.games.map((s) => ({ ...s, white: !s.white, opponent: d.players[0], score: OPPOSITE[s.score] ?? s.score })),
});

/** All counted games between two players, from the view of the first. */
export function crossCells(standings: Standing[], rounds: Round[]): Map<string, Seat[]> {
  const cells = new Map<string, Seat[]>();
  seats(standings.length, rounds.filter((r) => !r.extra)).forEach((list, player) => {
    for (const seat of list) cells.set(`${player} ${seat.opponent}`, [...(cells.get(`${player} ${seat.opponent}`) ?? []), seat]);
  });
  return cells;
}

/** `date` writes a single day, also an incomplete one. */
export function dateRange(from: string, to: string, { language, date }: { language: string; date: (iso: string) => string }, short = false): string {
  const parse = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return y && m && d ? new Date(y, m - 1, d) : null;
  };
  const [a, b] = [parse(from), parse(to)];
  if (!a || !b) return [...new Set([date(from), date(to)])].filter(Boolean).join(" – ");
  const format = new Intl.DateTimeFormat(language, short ? { day: "numeric", month: "short" } : { dateStyle: "medium" });
  return from === to ? format.format(b) : format.formatRange(a, b);
}

/** Safe on every file system. */
export const fileName = (name: string) => `${plain(name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "tournament"}.pgn`;
