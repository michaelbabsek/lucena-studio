import type { Chess } from "chessops/chess";
import { normalizeMove } from "chessops/chess";
import { isDrop, type Move } from "chessops/types";

// The 1858 moves of the network, seen from the side to move: first every way a queen or a knight can go, sorted by the
// square it comes from and the one it goes to, then the promotions to queen, rook and bishop. A pawn that arrives without
// one of these becomes a knight. Castling is written as the king taking its own rook, as chessops does.

export const POLICY_SIZE = 1858;
const PROMOTIONS = 1792;
const PIECES = ["queen", "rook", "bishop"];

/** Whether a queen or a knight on `from` could go to `to` on an empty board. */
export function reaches(from: number, to: number): boolean {
  const files = Math.abs((from & 7) - (to & 7));
  const ranks = Math.abs((from >> 3) - (to >> 3));
  return from !== to && (files === 0 || ranks === 0 || files === ranks || files * ranks === 2);
}

const places = new Int16Array(64 * 64).fill(-1);
/** What the shader needs for every move: from, to (6 bits each) and 1, 2 or 3 for queen, rook or bishop. */
export const moveCodes = new Uint32Array(POLICY_SIZE);

let next = 0;
for (let from = 0; from < 64; from++) {
  for (let to = 0; to < 64; to++) {
    if (!reaches(from, to)) continue;
    places[from * 64 + to] = next;
    moveCodes[next++] = from | (to << 6);
  }
}
for (let from = 0; from < 8; from++) {
  for (let to = Math.max(0, from - 1); to <= Math.min(7, from + 1); to++) {
    for (let piece = 0; piece < 3; piece++) {
      moveCodes[promotionIndex(from, to, piece)] = (48 + from) | ((56 + to) << 6) | ((piece + 1) << 12);
    }
  }
}

function promotionIndex(from: number, to: number, piece: number): number {
  return PROMOTIONS + 3 * (2 * from + to) + piece;
}

/** Place of a legal move among the moves of the network. */
export function policyIndex(pos: Chess, move: Move): number {
  const normal = normalizeMove(pos, move);
  if (isDrop(normal)) throw new Error("Lc0 does not know moves that drop a piece");
  const flip = pos.turn === "white" ? 0 : 56;
  const from = normal.from ^ flip;
  const to = normal.to ^ flip;
  const piece = normal.promotion ? PIECES.indexOf(normal.promotion) : -1;
  const index = piece < 0 ? places[from * 64 + to]! : promotionIndex(from & 7, to & 7, piece);
  if (index < 0) throw new Error("not a chess move");
  return index;
}
