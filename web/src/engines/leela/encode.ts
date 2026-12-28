import { pawnAttacks } from "chessops/attacks";
import type { Chess } from "chessops/chess";
import { makeBoardFen } from "chessops/fen";
import type { Color, Role } from "chessops/types";
import { opposite } from "chessops/util";

export { policyIndex } from "./policy";

// A position as Lc0 shows it to the network (INPUT_CLASSICAL_112_PLANE in its encoder.cc): 13 planes for each of the
// last eight positions, then castling rights, colour, half moves without progress, an empty and a full plane. The side to
// move always plays up the board.

export const PLANES = 112;
const POSITIONS = 8;
const PER_POSITION = 13;
const EXTRA = POSITIONS * PER_POSITION;
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR";
const PIECES: readonly Role[] = ["pawn", "knight", "bishop", "rook", "queen", "king"];

/**
 * The planes for the last position of `history` (oldest first, every position one half move after the one before).
 * `repetitions` says for every position how often it was there before. Without it this is found in `history`, which then
 * has to reach back to the last capture or pawn move; with it the last eight positions are enough.
 */
export function encode(history: readonly Chess[], repetitions?: readonly number[]): Float32Array {
  const current = history.at(-1);
  if (!current) throw new Error("no position to encode");
  const us = current.turn;
  const them = opposite(us);
  const flip = us === "white" ? 0 : 56;
  const planes = new Float32Array(PLANES * 64);

  for (let i = 0; i < POSITIONS; i++) {
    const at = history.length - 1 - i;
    const pos = history[Math.max(at, 0)]!;
    // Before the first known position Lc0 repeats that one, except before the start of a game.
    if (at < 0 && isStart(pos)) break;
    const base = i * PER_POSITION * 64;
    for (const [side, color] of [us, them].entries()) {
      for (const [kind, role] of PIECES.entries()) {
        const plane = base + (side * PIECES.length + kind) * 64;
        for (const square of pos.board.pieces(color, role)) planes[plane + (square ^ flip)] = 1;
      }
    }
    const repeated = repetitions ? (repetitions[Math.max(at, 0)] ?? 0) > 0 : isRepeated(history, Math.max(at, 0));
    if (repeated) planes.fill(1, base + 12 * 64, base + 13 * 64);
    const target = at < 0 ? passing(pos) : undefined;
    if (target !== undefined) {
      // The pawn that may be taken in passing has just moved, so before that it stood on its first square.
      const pawns = base + (pos.turn === us ? PIECES.length * 64 : 0);
      planes[pawns + (target ^ 8 ^ flip)] = 0;
      planes[pawns + (target ^ 24 ^ flip)] = 1;
    }
  }

  const fill = (plane: number, value: number) => planes.fill(value, (EXTRA + plane) * 64, (EXTRA + plane + 1) * 64);
  const can = (color: Color, side: "a" | "h") => (current.castles.rook[color][side] === undefined ? 0 : 1);
  fill(0, can(us, "a"));
  fill(1, can(us, "h"));
  fill(2, can(them, "a"));
  fill(3, can(them, "h"));
  fill(4, us === "black" ? 1 : 0);
  fill(5, current.halfmoves);
  fill(7, 1);
  return planes;
}

function isStart(pos: Chess): boolean {
  return pos.turn === "white" && pos.castles.castlingRights.size() === 4 && makeBoardFen(pos.board) === START;
}

/** The square on which a pawn could be taken in passing, if there is one that could do it. */
function passing(pos: Chess): number | undefined {
  const square = pos.epSquare;
  if (square === undefined) return undefined;
  const takers = pawnAttacks(opposite(pos.turn), square).intersect(pos.board.pieces(pos.turn, "pawn"));
  return takers.nonEmpty() ? square : undefined;
}

/** Whether the position at `at` was there before, as PositionHistory::ComputeLastMoveRepetitions of Lc0 finds it. */
export function isRepeated(history: readonly Chess[], at: number): boolean {
  const last = history[at]!;
  if (last.halfmoves < 4) return false;
  for (let i = at - 4; i >= 0; i -= 2) {
    const pos = history[i]!;
    if (same(pos, last)) return true;
    if (pos.halfmoves < 2) return false;
  }
  return false;
}

function same(a: Chess, b: Chess): boolean {
  return (
    a.board.white.equals(b.board.white) &&
    a.board.black.equals(b.board.black) &&
    PIECES.every((role) => a.board[role].equals(b.board[role])) &&
    a.castles.castlingRights.equals(b.castles.castlingRights) &&
    passing(a) === passing(b)
  );
}
