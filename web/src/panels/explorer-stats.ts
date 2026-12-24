// Numbers behind the explorer: shares, percentages that add up, and the comparison of two databases.
import type { Explorer, MoveStat } from "@/lib/api";

export type Turn = "white" | "black";
type Results = Pick<MoveStat, "white" | "draws" | "black">;

export interface Row extends MoveStat {
  games: number;
  /** 0 to 1 */
  share: number;
}

export const gamesOf = (r: Results) => r.white + r.draws + r.black;

/** Points of the side to move, 0 to 1. */
export function score(r: Results, turn: Turn): number {
  const games = gamesOf(r);
  return games ? (r[turn] + r.draws / 2) / games : 0;
}

export function rowsOf(data: Explorer): Row[] {
  return data.moves.map((m) => ({ ...m, games: gamesOf(m), share: data.total ? gamesOf(m) / data.total : 0 }));
}

export function sum(rows: MoveStat[]): Results & { averageElo: number | null } {
  const out = { white: 0, draws: 0, black: 0 };
  let [elo, rated] = [0, 0];
  for (const r of rows) {
    out.white += r.white;
    out.draws += r.draws;
    out.black += r.black;
    if (r.averageElo !== null) {
      elo += r.averageElo * gamesOf(r);
      rated += gamesOf(r);
    }
  }
  return { ...out, averageElo: rated ? Math.round(elo / rated) : null };
}

/** Whole percentages that always add up to 100 (largest remainder). */
export function percentages(r: Results): [white: number, draws: number, black: number] {
  const total = gamesOf(r);
  if (!total) return [0, 0, 0];
  const exact = [r.white, r.draws, r.black].map((n) => (n / total) * 100);
  const out = exact.map(Math.floor);
  const order = [0, 1, 2].sort((a, b) => (exact[b]! % 1) - (exact[a]! % 1));
  const missing = 100 - out.reduce((a, b) => a + b, 0);
  for (const i of order.slice(0, missing)) out[i]!++;
  return out as [number, number, number];
}

/** Rare moves are folded into one line; a single rare move is not worth folding. */
export function fold<T>(rows: T[], share: (row: T) => number): { main: T[]; rest: T[] } {
  const frequent = [...rows].sort((a, b) => share(b) - share(a));
  const main = new Set(frequent.filter((r, i) => i < 5 || share(r) >= 0.01));
  if (rows.length - main.size < 2) return { main: rows, rest: [] };
  return { main: rows.filter((r) => main.has(r)), rest: rows.filter((r) => !main.has(r)) };
}

export function sortRows<T>(rows: T[], value: (row: T) => number | string | null, descending: boolean): T[] {
  const direction = descending ? -1 : 1;
  return [...rows].sort((x, y) => {
    const [a, b] = [value(x), value(y)];
    if (a === null || b === null) return Number(a === null) - Number(b === null);
    return (typeof a === "string" ? a.localeCompare(String(b)) : a - Number(b)) * direction;
  });
}

export interface Pair {
  san: string;
  uci: string;
  a: Row | undefined;
  b: Row | undefined;
  /** Share in A minus share in B, −1 to 1. */
  share: number;
  /** Points of the side to move in A minus those in B; null if one side has no games. */
  points: number | null;
  /** The difference is large and hardly due to chance. */
  shareStands: boolean;
  pointsStand: boolean;
}

const LEAST = 0.05;
const DEVIATIONS = 2.5;
const stands = (difference: number, variance: number) => Math.abs(difference) >= LEAST && Math.abs(difference) >= DEVIATIONS * Math.sqrt(variance);

const variance = (r: Results, turn: Turn) => {
  const games = gamesOf(r);
  return (r[turn] + r.draws / 4) / games - score(r, turn) ** 2;
};

export function compare(a: Explorer, b: Explorer, turn: Turn): Pair[] {
  const pairs = new Map<string, { a?: Row; b?: Row }>();
  for (const row of rowsOf(a)) pairs.set(row.uci, { a: row });
  for (const row of rowsOf(b)) pairs.set(row.uci, { ...pairs.get(row.uci), b: row });
  return [...pairs].map(([uci, { a: x, b: y }]) => {
    const share = (x?.share ?? 0) - (y?.share ?? 0);
    const common = ((x?.games ?? 0) + (y?.games ?? 0)) / (a.total + b.total);
    const points = x && y ? score(x, turn) - score(y, turn) : null;
    return {
      san: (x ?? y)?.san ?? uci,
      uci,
      a: x,
      b: y,
      share,
      points,
      shareStands: a.total > 0 && b.total > 0 && stands(share, common * (1 - common) * (1 / a.total + 1 / b.total)),
      // Ten games are the least for which the spread of the results says anything.
      pointsStand: !!x && !!y && Math.min(x.games, y.games) >= 10 && stands(points ?? 0, variance(x, turn) / x.games + variance(y, turn) / y.games),
    };
  });
}

export const larger = (p: Pair) => Math.max(p.a?.share ?? 0, p.b?.share ?? 0);

/** The move whose share differs most, if any difference stands. */
export function standout(pairs: Pair[]): Pair | undefined {
  return pairs.filter((p) => p.shareStands).sort((x, y) => Math.abs(y.share) - Math.abs(x.share))[0];
}
