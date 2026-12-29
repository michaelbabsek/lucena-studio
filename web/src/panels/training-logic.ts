// Pure helpers of the training window.
import { describeLine, emptyTree, fenAt, nodeAt, play } from "@/lib/game";
import { formatScore } from "@/lib/engine";
import type { Activity, Overview, Score } from "./training-api";

export type Grade = "clean" | "helped" | "failed";
/** 0 none, 1 the piece, 2 the whole move. */
export type HintLevel = 0 | 1 | 2;

/** Whoever saw the move has not found it; a hint or a wrong try only keeps the gap from growing. */
export function gradeOf(wrong: number, hint: HintLevel, gaveUp: boolean): Grade {
  if (gaveUp || hint === 2) return "failed";
  return wrong > 0 || hint > 0 ? "helped" : "clean";
}

/** Position after the first `count` moves of a line, with the move that led there. */
export function follow(fen: string, line: string[], count: number): { fen: string; last?: string } {
  let now = { tree: emptyTree(fen), path: [] as readonly number[] };
  let last: string | undefined;
  for (const uci of line.slice(0, count)) {
    const next = play(now.tree, now.path, uci);
    if (!next) break;
    now = next;
    last = nodeAt(now.tree, now.path)?.uci ?? uci;
  }
  return { fen: fenAt(now.tree, now.path), last };
}

/** Castling as the king's move, also if it was written as "king takes rook". */
export const plainUci = (fen: string, uci: string) => follow(fen, [uci], 1).last ?? uci;

/** "23." or "23…" and the move, ready to be shown. */
export function moveName(fen: string, uci: string): { label: string; san: string } {
  return describeLine(fen, [uci], 1)[0] ?? { label: "", san: uci };
}

export const scoreText = (s: Pick<Score, "cp" | "mate">) => (s.mate === 0 ? "#" : formatScore(s));

export interface Cell {
  day: number;
  count: number;
  solved: number;
  /** 0 nothing, 1 to 4 for more and more reviews. */
  level: 0 | 1 | 2 | 3 | 4;
}

const level = (count: number): Cell["level"] => (count === 0 ? 0 : count < 5 ? 1 : count < 10 ? 2 : count < 20 ? 3 : 4);

/** Day 0 was a Thursday; weeks start on Monday. */
export const weekday = (day: number) => (day + 3) % 7;

/** Columns of up to seven days, the last one ends today. */
export function calendar(activity: Activity[], today: number, weeks: number): Cell[][] {
  const known = new Map(activity.map((a) => [a.day, a]));
  const monday = today - weekday(today);
  return Array.from({ length: weeks }, (_, w) => {
    const first = monday - (weeks - 1 - w) * 7;
    return Array.from({ length: Math.min(7, today - first + 1) }, (_, i) => {
      const { count = 0, solved = 0 } = known.get(first + i) ?? {};
      return { day: first + i, count, solved, level: level(count) };
    });
  });
}

type Counts = Pick<Overview, "due" | "fresh" | "waiting">;
/** What is left for today; with `more` all new exercises count, not only the portion of the day. */
export const todayOf = (data: Counts, more = false) => data.due + (more ? data.waiting : data.fresh);

/** New exercises per day, as on the backend. */
export const PER_DAY = 10;
/** Why there is less to solve than mistakes were found: some are below the threshold, some wait for another day. */
export const shortfall = (data: Counts & Pick<Overview, "exercises">, found: number | undefined) => ({
  small: Math.max(0, (found ?? data.exercises) - data.exercises),
  daily: data.waiting > data.fresh,
});

/** The backend counts local days since 1970. */
export const dayToIso = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10);

/** Seconds a search still needs, once there is enough to estimate from. */
export function remaining(progress: number, seconds: number): number | null {
  return progress < 0.08 || seconds < 2 ? null : Math.ceil((seconds * (1 - progress)) / progress / 5) * 5;
}

/**
 * The repertoires to practise. The window keeps them as a list of ids or as "all", which includes later ones. As long as
 * nothing was chosen it is the one that is selected everywhere else.
 */
export function chosenBooks<T extends { id: number }>(list: T[], choice: unknown, selected: number | null): T[] {
  if (list.length === 1 || choice === "all") return list;
  const ids = typeof choice === "string" ? choice.split(",").map(Number) : [selected];
  return list.filter((b) => ids.includes(b.id));
}
/** What the window keeps after a repertoire was ticked or unticked. */
export function toggleBook(list: { id: number }[], chosen: { id: number }[], id: number): string {
  const ids = list.map((b) => b.id).filter((n) => chosen.some((b) => b.id === n) !== (n === id));
  return ids.length === list.length ? "all" : ids.join();
}
