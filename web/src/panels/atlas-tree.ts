// The numbers behind the opening atlas: loading, layout and the meaning of colours. No React in here.
import { ApiError } from "@/lib/api";
import { backend } from "@/lib/backend";
import { type MoveNode, emptyTree, nodesAlong, play } from "@/lib/game";

type Results = [white: number, draws: number, black: number];

interface Opening {
  eco: string;
  name: string;
}

export interface Branch {
  uci: string;
  san: string;
  games: Results;
  other?: number;
  opening?: Opening;
  twin?: number;
  children: Branch[];
}

export interface Atlas {
  games: Results;
  /** White's score in percent over the whole selection: the neutral middle of the colours. */
  average: number;
  other: number | null;
  opening: Opening | null;
  children: Branch[];
}

export interface AtlasQuery {
  source: string;
  fen: string;
  /** UCI moves from `fen` to the picture, separated by commas. */
  moves: string;
  depth: number;
  min?: number;
  minElo?: number;
  player?: string;
  color?: string;
  against?: string;
  againstMinElo?: number;
}

export async function loadAtlas(query: AtlasQuery, signal: AbortSignal): Promise<Atlas> {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) if (value !== undefined) params.set(name, String(value));
  const response = await backend(`/atlas?${params}`, { signal });
  const body = (await response.json()) as Atlas | { error: string };
  if ("error" in body) throw new ApiError(body.error);
  return body;
}

/** One move in the picture. `top` and `height` are shares of the games in the position the picture starts from. */
export interface Cell {
  index: number;
  parent: number;
  depth: number;
  uci: string;
  san: string;
  results: Results;
  games: number;
  /** Part of the games in the position before the move, 0 to 1. */
  share: number;
  /** The same part in the compared database, or null if too few games got there. */
  otherShare: number | null;
  eco: string;
  name: string;
  /** What this move adds to the opening's name. */
  label: string;
  twin?: number;
  top: number;
  height: number;
  children: number[];
}

/** Below this many games before the move, a comparison of shares says nothing. */
const COMPARABLE = 5;

const sum = (r: Results) => r[0] + r[1] + r[2];

export const scoreOf = (r: Results) => ((r[0] + r[1] / 2) / Math.max(1, sum(r))) * 100;

/** "Sicilian Defense: Najdorf Variation" after "Sicilian Defense: Open" adds "Najdorf Variation". */
export function addedName(name: string, before: string): string {
  if (before.startsWith(name)) return "";
  if (before && name.startsWith(before)) return name.slice(before.length).replace(/^[:,]\s*/, "");
  const family = before.split(":")[0];
  return family && name.startsWith(`${family}: `) ? name.slice(family.length + 2) : name;
}

/** Whole percent; rare moves are not rounded to nothing. */
export const share = (part: number) => `${part > 0 && part < 0.005 ? "<1" : Math.round(part * 100)} %`;

/** All cells, parents before their children, most played moves on top. */
export function layout(atlas: Atlas): Cell[] {
  const all = sum(atlas.games);
  const cells: Cell[] = [];
  const place = (branches: Branch[], parent: number, depth: number, start: number, before: number, otherBefore: number | null, eco: string, name: string) => {
    let top = start;
    return branches.map((b) => {
      const games = sum(b.games);
      const cell: Cell = {
        index: cells.length,
        parent,
        depth,
        uci: b.uci,
        san: b.san,
        results: b.games,
        games,
        share: games / before,
        otherShare: b.other !== undefined && otherBefore !== null && otherBefore >= COMPARABLE && before >= COMPARABLE ? b.other / otherBefore : null,
        eco: b.opening?.eco ?? eco,
        name: b.opening?.name ?? name,
        label: b.opening ? addedName(b.opening.name, name) : "",
        twin: b.twin,
        top,
        height: games / all,
        children: [],
      };
      cells.push(cell);
      cell.children = place(b.children, cell.index, depth + 1, top, games, b.other ?? null, cell.eco, cell.name);
      top += cell.height;
      return cell.index;
    });
  };
  if (all) place(atlas.children, -1, 0, 0, all, atlas.other, atlas.opening?.eco ?? "", atlas.opening?.name ?? "");
  return cells;
}

/** The cell and everything before it, first move first. */
export function lineTo(cells: Cell[], index: number): Cell[] {
  const line: Cell[] = [];
  for (let c = cells[index]; c; c = cells[c.parent]) line.unshift(c);
  return line;
}

export function find(cells: Cell[], moves: string[]): Cell | undefined {
  let list = cells.filter((c) => c.parent === -1);
  let cell: Cell | undefined;
  for (const uci of moves) {
    cell = list.find((c) => c.uci === uci);
    if (!cell) return undefined;
    list = cell.children.map((i) => cells[i] as Cell);
  }
  return cell;
}

/** The moves after `start` with their positions. Stops at the first illegal one. */
export function replay(start: string, moves: string[]): MoveNode[] {
  let now: ReturnType<typeof play> = { tree: emptyTree(start), path: [] };
  for (const uci of moves) {
    const next = play(now.tree, now.path, uci);
    if (!next) break;
    now = next;
  }
  return nodesAlong(now.tree, now.path);
}

/** "3." for a white move, "3…" for a black one, counted from the position in `fen`. */
export function moveNumber(fen: string, ply: number): { label: string; white: boolean } {
  const [, turn, , , , full] = fen.split(" ");
  const half = (Number(full) || 1) * 2 + (turn === "b" ? 1 : 0) + ply;
  return { label: `${Math.floor(half / 2)}${half % 2 ? "…" : "."}`, white: half % 2 === 0 };
}

/** -3 to 3, 0 is neutral. */
export type Step = -3 | -2 | -1 | 0 | 1 | 2 | 3;

const step = (value: number, limits: readonly [number, number, number]): Step => {
  const size = limits.filter((l) => Math.abs(value) >= l).length;
  return (value < 0 ? -size : size) as Step;
};

/** Points of White's score away from the average. */
export const SCORE_LIMITS = [1, 3, 6] as const;
/** Percentage points of difference in how often a move is chosen. */
export const SHARE_LIMITS = [5, 15, 30] as const;

/** Forty average games are mixed in, so that a handful of results does not shout. */
export function scoreStep(cell: Pick<Cell, "results" | "games">, average: number): Step {
  const score = (scoreOf(cell.results) * cell.games + average * 40) / (cell.games + 40);
  return step(score - average, SCORE_LIMITS);
}

/** Positive: the first database of the comparison plays the move more often. */
export function shareStep(cell: Pick<Cell, "share" | "otherShare">, swapped: boolean): Step | null {
  if (cell.otherShare === null) return null;
  return step((cell.share - cell.otherShare) * (swapped ? -100 : 100), SHARE_LIMITS);
}

/*
 * Computed in OKLCH with equal lightness steps per arm, for each scheme on its own card colour. Checked: neighbours and
 * mirrored steps stay apart with protanopia and deuteranopia, the ink reaches 4.6:1 on every step. Do not adjust by eye.
 */
const DARK = "#1a0205";
const LIGHT = "#ffffff";
const fill = (light: string, dark: string, lightInk: string, darkInk: string) => ({ background: `light-dark(${light}, ${dark})`, color: `light-dark(${lightInk}, ${darkInk})` });
const NEUTRAL = { background: "var(--neutral)", color: `light-dark(${DARK}, ${LIGHT})` };

/** From "good for Black" (blue) to "good for White" (gold). */
export const SCORE_FILLS = [
  fill("#3a6cce", "#76acfc", LIGHT, DARK),
  fill("#6d97e5", "#4c80cd", DARK, DARK),
  fill("#a4beef", "#3a5b8d", DARK, LIGHT),
  NEUTRAL,
  fill("#e3b47d", "#735526", DARK, LIGHT),
  fill("#cd8725", "#a7751f", DARK, DARK),
  fill("#9d6300", "#de9c26", LIGHT, DARK),
];

/** From "less often" (violet) to "more often" (green). */
export const SHARE_FILLS = [
  fill("#8b44b8", "#c690ec", LIGHT, DARK),
  fill("#b180d4", "#9a66be", DARK, DARK),
  fill("#ceb0e5", "#6c4984", DARK, LIGHT),
  NEUTRAL,
  fill("#95cdab", "#34674d", DARK, LIGHT),
  fill("#56ad7e", "#42926b", DARK, DARK),
  fill("#227f53", "#53c48e", LIGHT, DARK),
];
