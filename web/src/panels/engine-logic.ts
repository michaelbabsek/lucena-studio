import { NO_GPU } from "@/engines/gpu";
import { NO_THREADS } from "@/engines/session";
import type { Line } from "@/lib/engine";
import { type Path, type Tree, emptyTree, isLegalFen, nodeAt, nodesAlong, play, position } from "@/lib/game";

/** What an engine that calculates starts with. */
export const SEARCH = { depth: 24, threads: 2 };

export type Outcome = "whiteMates" | "blackMates" | "stalemate" | "material";

/** Why there is nothing left to analyse, or null. */
export function outcomeOf(fen: string): Outcome | null {
  const pos = position(fen);
  if (pos.isCheckmate()) return pos.turn === "black" ? "whiteMates" : "blackMates";
  if (pos.isStalemate()) return "stalemate";
  return pos.isInsufficientMaterial() ? "material" : null;
}

export function countMoves(fen: string): number {
  let moves = 0;
  for (const squares of position(fen).allDests().values()) moves += squares.size();
  return moves;
}

/** The same position with the other side to move, or null if that side could take the king. */
export function threatFen(fen: string): string | null {
  const [pieces, turn, castling, , half, full] = fen.split(" ");
  const swapped = [pieces, turn === "w" ? "b" : "w", castling, "-", half, full].join(" ");
  return isLegalFen(swapped) && !outcomeOf(swapped) ? swapped : null;
}

/** The last move before a position, with its number. */
export function lastMove(tree: Tree, path: Path): { label: string; san: string } | null {
  const node = nodeAt(tree, path);
  if (!node || !path.length) return null;
  const [, turn, , , , full] = node.fen.split(" ");
  return { label: turn === "b" ? `${full}.` : `${Number(full) - 1}…`, san: node.san };
}

export function fenAfter(fen: string, moves: string[]): string {
  let now: { tree: Tree; path: Path } = { tree: emptyTree(fen), path: [] };
  for (const uci of moves) now = play(now.tree, now.path, uci) ?? now;
  return nodeAt(now.tree, now.path)?.fen ?? fen;
}

/** Moves that lead to the current position, as the backend expects them. */
export const movesTo = (tree: Tree, path: Path) => nodesAlong(tree, path).map((n) => n.uci);

interface Box {
  left: number;
  top: number;
  bottom: number;
}

const GAP = 6;
const SIZE = 172;

/** Puts the preview board below or above the move, or beside it in a flat window. It never covers the move itself. */
export function placePreview(panel: { width: number; height: number }, move: Box): { left: number; top: number; size: number } {
  const below = panel.height - move.bottom - 2 * GAP;
  const above = move.top - 2 * GAP;
  const clamp = (value: number, max: number) => Math.max(GAP, Math.min(value, max - GAP));
  const room = below >= SIZE ? below : Math.max(below, above);
  if (room >= 110) {
    const size = Math.min(SIZE, room, panel.width - 2 * GAP);
    return { size, left: clamp(move.left, panel.width - size), top: room === below ? move.bottom + GAP : move.top - GAP - size };
  }
  const size = Math.min(SIZE, panel.height - 2 * GAP, panel.width / 2 - GAP);
  return { size, left: move.left < panel.width / 2 ? panel.width - size - GAP : GAP, top: clamp((move.top + move.bottom - size) / 2, panel.height - size) };
}

export type ErrorKind = "busy" | "crashed" | "connection" | "timeout" | "start" | "graphics" | "threads" | "other";

export function errorKind(message: string): ErrorKind {
  if (message === NO_GPU) return "graphics";
  if (message === NO_THREADS) return "threads";
  if (message.startsWith("too many engines")) return "busy";
  if (message.startsWith("engine stopped")) return "crashed";
  if (message.startsWith("connection")) return "connection";
  if (message.startsWith("engine did not answer")) return "timeout";
  return message.startsWith("engine failed") ? "start" : "other";
}

/** Points of the evaluation curve. The scale always shows zero and ends at ten pawns. */
export function curve(trace: Pick<Line, "depth" | "cp" | "mate">[], width: number, height: number): { points: [number, number][]; zero: number } {
  const values = trace.map((l) => (l.mate !== null ? Math.sign(l.mate) * 1000 : Math.max(-1000, Math.min(1000, l.cp ?? 0))));
  const low = Math.min(-20, ...values);
  const high = Math.max(20, ...values);
  const y = (value: number) => 1.5 + ((high - value) / (high - low)) * (height - 3);
  const first = trace[0]?.depth ?? 0;
  const span = Math.max(1, (trace.at(-1)?.depth ?? 0) - first);
  return { points: values.map((v, i) => [2 + (((trace[i]?.depth ?? 0) - first) / span) * (width - 5), y(v)]), zero: y(0) };
}
