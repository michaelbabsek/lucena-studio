import type { Chess } from "chessops/chess";
import { normalizeMove } from "chessops/chess";
import { pawnAttacks } from "chessops/attacks";
import { SquareSet } from "chessops/squareSet";
import { isDrop, type Move, type NormalMove, type Role } from "chessops/types";
import { kingCastlesTo, makeSquare, opposite, parseUci } from "chessops/util";
import { encode, policyIndex } from "./encode";
import type { Input } from "./types";

// Moves are numbers here: from, to (6 bits each) and the promotion. Castling is the king taking its own rook.
const PROMOTIONS: readonly (Role | undefined)[] = [undefined, "queen", "rook", "bishop", "knight"];
const LETTERS = ["", "q", "r", "b", "n"];

export function unpack(move: number): NormalMove {
  const promotion = PROMOTIONS[move >> 12];
  return promotion ? { from: move & 63, to: (move >> 6) & 63, promotion } : { from: move & 63, to: (move >> 6) & 63 };
}

function pack(move: NormalMove): number {
  return move.from | (move.to << 6) | (PROMOTIONS.indexOf(move.promotion) << 12);
}

/** Reads a move in UCI notation. Throws if it is not legal. */
export function readMove(pos: Chess, uci: string): number {
  const move: Move | undefined = parseUci(uci);
  if (!move || isDrop(move) || !pos.isLegal(move)) throw new Error(`illegal move ${uci}`);
  return pack(normalizeMove(pos, move) as NormalMove);
}

/** UCI notation, castling as the king's own move. */
export function writeMove(pos: Chess, move: number): string {
  const from = move & 63;
  let to = (move >> 6) & 63;
  if (pos.board.king.has(from) && pos.board[pos.turn].has(to)) to = kingCastlesTo(pos.turn, to > from ? "h" : "a");
  return makeSquare(from) + makeSquare(to) + LETTERS[move >> 12];
}

const found = new Uint16Array(256);
/** All legal moves. */
export function legalMoves(pos: Chess): Uint16Array {
  const ctx = pos.ctx();
  const pawns = pos.board.pawn;
  let count = 0;
  for (const from of pos.board[pos.turn]) {
    const pawn = pawns.has(from);
    for (const to of pos.dests(from, ctx)) {
      const move = from | (to << 6);
      if (pawn && (to < 8 || to >= 56)) for (let p = 1; p <= 4; p++) found[count++] = move | (p << 12);
      else found[count++] = move;
    }
  }
  return found.slice(0, count);
}

/** Whether anybody can still win, by Lc0's simple rule. */
export function canMate({ board }: Chess): boolean {
  if (board.pawn.nonEmpty() || board.rook.nonEmpty() || board.queen.nonEmpty()) return true;
  if (board.occupied.size() < 4) return false;
  if (board.knight.nonEmpty()) return true;
  return board.bishop.intersects(SquareSet.lightSquares()) && board.bishop.intersects(SquareSet.darkSquares());
}

/** 53 bits that stand for pieces, side to move, castling and a pawn that can be taken in passing. */
export function keyOf(pos: Chess): number {
  let a = pos.turn === "white" ? 0x9e3779b9 : 0x7f4a7c15;
  let b = 0x51ed270b;
  const mix = (x: number) => {
    a = Math.imul(a ^ x, 0x85ebca6b);
    a ^= a >>> 15;
    b = Math.imul(b ^ x, 0xc2b2ae35) + a;
    b ^= b >>> 13;
  };
  const { board, castles, epSquare } = pos;
  for (const set of [board.white, board.pawn, board.knight, board.bishop, board.rook, board.queen, board.king, castles.castlingRights]) {
    mix(set.lo);
    mix(set.hi);
  }
  // Which squares are taken follows from the kinds of pieces, so the black pieces need no turn of their own.
  const passing = epSquare !== undefined && pawnAttacks(opposite(pos.turn), epSquare).intersect(board.pawn).intersects(board[pos.turn]);
  mix(passing ? epSquare + 1 : 0);
  return number(a, b);
}
const number = (a: number, b: number) => (a >>> 0) * 0x200000 + (b >>> 11);

/** The game up to the position that is asked about, and from there the moves of the search. */
export class Path {
  private readonly positions: Chess[];
  private readonly keys: number[];
  /** How often each position was there before, and how many half moves ago the last time. */
  private readonly repetitions = [0];
  private readonly cycles = [0];
  private readonly moves: number[] = [];
  private readonly root: number;

  constructor(start: Chess, moves: readonly string[]) {
    this.positions = [start];
    this.keys = [keyOf(start)];
    for (const uci of moves) this.push(readMove(this.last, uci));
    this.root = this.moves.length;
  }

  get last(): Chess {
    return this.positions[this.positions.length - 1]!;
  }
  get repeated(): number {
    return this.repetitions[this.repetitions.length - 1]!;
  }
  get cycle(): number {
    return this.cycles[this.cycles.length - 1]!;
  }

  /** The move after so many half moves of the game. */
  moveAt(ply: number): number {
    return this.moves[ply]!;
  }

  /** Goes to where these moves lead from the position asked about. Most of the way is usually the same as before. */
  go(moves: readonly number[]): void {
    let same = 0;
    while (same < moves.length && this.moves[this.root + same] === moves[same]) same++;
    const length = this.root + same;
    this.moves.length = length;
    this.positions.length = this.keys.length = this.repetitions.length = this.cycles.length = length + 1;
    for (let i = same; i < moves.length; i++) this.push(moves[i]!);
  }

  private push(move: number): void {
    const pos = this.last.clone();
    pos.play(unpack(move));
    const key = keyOf(pos);
    let repetitions = 0;
    let cycle = 0;
    const at = this.positions.length;
    for (let back = 4; back <= Math.min(pos.halfmoves, at); back += 2) {
      if (this.keys[at - back] !== key) continue;
      repetitions = 1 + this.repetitions[at - back]!;
      cycle = back;
      break;
    }
    this.positions.push(pos);
    this.keys.push(key);
    this.repetitions.push(repetitions);
    this.cycles.push(cycle);
    this.moves.push(move);
  }

  /** Equal for positions the network may treat alike. As Lc0 does by default, this leaves out the moves before. */
  get cacheKey(): number {
    const key = this.keys[this.keys.length - 1]!;
    const extra = this.last.halfmoves * 4 + Math.min(this.repeated, 3) + 1;
    const low = Math.imul((key % 0x100000000) ^ Math.imul(extra, 0x9e3779b1), 0x85ebca6b);
    const high = Math.imul(Math.floor(key / 0x200000) ^ Math.imul(extra, 0xc2b2ae35), 0x27d4eb2f);
    return number(high ^ (low >>> 16), low ^ (high >>> 15));
  }

  input(moves: Uint16Array): Input {
    const pos = this.last;
    const places = new Uint16Array(moves.length);
    for (let i = 0; i < moves.length; i++) places[i] = policyIndex(pos, unpack(moves[i]!));
    return { planes: encode(this.positions.slice(-8), this.repetitions.slice(-8)), moves: places };
  }
}
