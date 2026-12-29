// What the "moves by level" window knows: requests and the pure logic behind the chart.
import { useEffect, useState } from "react";
import { ApiError } from "@/lib/api";
import { backend } from "@/lib/backend";
import { useRemote } from "@/lib/data";
import { type MoveNode, type Path, START_FEN, type Tree, mainlineEnd, nodesAlong } from "@/lib/game";

export interface Choice {
  uci: string;
  san: string;
  /** One value per level. */
  percent: number[];
}
export interface Chances {
  levels: number[];
  moves: Choice[];
}
export interface Judged {
  uci: string;
  cp: number | null;
  mate: number | null;
  loss: number;
}
export interface Verdict {
  best: string | null;
  moves: Judged[];
}
export interface Humanity {
  levels: number[];
  plies: number[][];
}

/** Loss of expected score in percentage points: inaccuracy, mistake, blunder (the steps Lichess uses). */
const STEPS = [5, 10, 15] as const;
/** Rarer moves are not typical for a level. */
const TYPICAL = 4;

export async function post<T>(path: string, line: Line, signal: AbortSignal): Promise<T> {
  const response = await backend(`/levels${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(line),
    signal,
  });
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || !body) throw new ApiError(body?.error ?? response.statusText);
  return body;
}

interface Line {
  engine?: string;
  start?: string;
  moves: string[];
}
const lineOf = (engine: string | undefined, tree: Tree, nodes: MoveNode[]): Line => ({
  ...(engine && { engine }),
  ...(tree.start === START_FEN ? {} : { start: tree.start }),
  moves: nodes.map((n) => n.uci),
});

/** The value, once it has stayed the same for `delay` milliseconds. */
function useSettled(value: string, delay: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/** Results carry the key they were made for, because `useRemote` keeps the previous data while loading. */
const tagged = <T>(path: string, key: string, line: Line) => async (signal: AbortSignal) => ({ key, value: await post<T>(path, line, signal) });

export function useChances(engine: string | undefined, tree: Tree, path: Path) {
  const line = lineOf(engine, tree, nodesAlong(tree, path));
  const key = JSON.stringify(line);
  const chances = useRemote(key, tagged<Chances>("", key, line));
  // Stockfish needs a moment, so stepping through a game quickly does not start it.
  const settled = useSettled(key, 220);
  const verdict = useRemote(settled === key ? key : null, tagged<Verdict>("/verdict", key, line));
  return { key, chances, verdict };
}

/** The whole line through the current position, up to its end. */
export function useHumanity(engine: string | undefined, tree: Tree, path: Path) {
  const nodes = nodesAlong(tree, mainlineEnd(tree, path));
  const line = lineOf(engine, tree, nodes);
  const key = useSettled(JSON.stringify(line), 150);
  const remote = useRemote(nodes.length ? key : null, (signal) => post<Humanity>("/game", JSON.parse(key) as Line, signal));
  return { nodes, data: remote.data?.plies.length === nodes.length ? remote.data : undefined, error: remote.error };
}

export type Mark = "" | "?!" | "?" | "??";
export const markOf = (loss = 0): Mark => (loss < STEPS[0] ? "" : loss < STEPS[1] ? "?!" : loss < STEPS[2] ? "?" : "??");

const peak = (c: Choice) => Math.max(...c.percent);

/** The moves worth a line: the most popular ones, always with the best move and the move of the game. */
export function shownMoves(moves: Choice[], always: (string | undefined)[], max: number, least = 4): Choice[] {
  const wanted = moves.filter((m) => always.includes(m.uci));
  const popular = moves.filter((m) => !always.includes(m.uci) && peak(m) >= least);
  const kept = new Set([...wanted, ...popular.slice(0, Math.max(0, max - wanted.length))]);
  return moves.filter((m) => kept.has(m));
}

export interface Typical {
  move: Choice;
  loss: number;
  /** Indexes of the levels on which this is the most frequent mistake. */
  at: number[];
}

/** The most frequent clearly inferior move of every level, one entry per move, from weak to strong levels. */
export function typicalMistakes({ levels, moves }: Chances, verdict: Verdict, best: string | undefined): Typical[] {
  const loss = new Map(verdict.moves.map((m) => [m.uci, m.loss]));
  const bad = moves.filter((m) => m.uci !== best && markOf(loss.get(m.uci)));
  const out = new Map<string, Typical>();
  levels.forEach((_, i) => {
    const top = bad.reduce<Choice | undefined>((a, b) => ((b.percent[i] ?? 0) > (a?.percent[i] ?? 0) ? b : a), undefined);
    if (!top || (top.percent[i] ?? 0) < TYPICAL) return;
    const known = out.get(top.uci);
    if (known) known.at.push(i);
    else out.set(top.uci, { move: top, loss: loss.get(top.uci) ?? 0, at: [i] });
  });
  return [...out.values()];
}

/** "1100, 1300–1500" */
export function ranges(levels: number[], at: number[]): string {
  const runs: [number, number][] = [];
  for (const i of at) {
    const last = runs.at(-1);
    if (last?.[1] === i - 1) last[1] = i;
    else runs.push([i, i]);
  }
  return runs.map(([a, b]) => (a === b ? levels[a] : `${levels[a]}–${levels[b]}`)).join(", ");
}

/** Moves labels apart that would overlap, keeping their order and staying inside `[0, height]`. */
export function spread(wanted: number[], gap: number, height: number): number[] {
  const order = wanted.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  let low = Number.NEGATIVE_INFINITY;
  for (const o of order) low = o.y = Math.max(o.y, low + gap);
  let high = height + gap;
  for (const o of order.reverse()) high = o.y = Math.min(o.y, high - gap);
  const out: number[] = [];
  for (const o of order) out[o.i] = o.y;
  return out;
}

/** Upper end of the axis and its steps. */
export function scale(highest: number): { top: number; ticks: number[] } {
  const top = [20, 40, 60, 80].find((t) => highest <= t) ?? 100;
  const step = top === 20 ? 10 : top === 100 ? 50 : top / 2;
  return { top, ticks: Array.from({ length: top / step + 1 }, (_, i) => i * step) };
}

/** Average probability of one side's moves on a level, and the level that predicts these moves best. */
export function portrait({ levels, plies }: Humanity, first: number, level: number): { average: number; similar: number } | null {
  const own = plies.filter((_, i) => i % 2 === first);
  if (own.length < 12) return null;
  const average = own.reduce((sum, p) => sum + (p[level] ?? 0), 0) / own.length;
  const fit = levels.map((_, i) => own.reduce((sum, p) => sum + Math.log(Math.max(p[i] ?? 0, 0.5)), 0));
  return { average, similar: fit.indexOf(Math.max(...fit)) };
}
