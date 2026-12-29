// SPDX-License-Identifier: AGPL-3.0-only
// What the network sees of a game, and how its answers belong to the legal moves.
import { Chess, type Position, normalizeMove } from "chessops/chess";
import { INITIAL_FEN, parseFen } from "chessops/fen";
import { makeSan } from "chessops/san";
import { type NormalMove, ROLES, type Role } from "chessops/types";
import { makeUci, parseUci, squareFile, squareRank } from "chessops/util";
import type { Chance } from "@/lib/engine";
import { PLANES, SQUARES } from "./network";

const HISTORY = 8;
const KINDS = PLANES / HISTORY;
/** In the order of the network. */
const PIECES: readonly Role[] = ["pawn", "knight", "bishop", "rook", "queen", "king"];
const PROMOTIONS: readonly Role[] = ["queen", "rook", "bishop", "knight"];

/** The network always plays up the board, so Black's side is mirrored. */
const seen = (pos: Position, square: number) => (pos.turn === "white" ? square : square ^ 56);

export class Game {
  private constructor(
    private readonly pos: Position,
    /** The last positions, oldest first. */
    private readonly history: Uint8Array[],
  ) {}

  /** `null` if the position or a move is not legal. */
  static parse(start: string | undefined, moves: readonly string[]): Game | null {
    const setup = parseFen(start ?? INITIAL_FEN);
    if (setup.isErr) return null;
    const read = Chess.fromSetup(setup.value);
    if (read.isErr) return null;
    const pos = read.value;
    const history = [kinds(pos)];
    for (const uci of moves) {
      const written = parseUci(uci);
      // chessops writes castling as "king takes rook".
      const move = written && normalizeMove(pos, written);
      if (!move || !pos.isLegal(move)) return null;
      pos.play(move);
      history.push(kinds(pos));
      if (history.length > HISTORY) history.shift();
    }
    return new Game(pos, history);
  }

  /** 1 where a square has a piece: `PLANES` numbers per square. A short history is filled up with its oldest position. */
  planes(): Uint8Array {
    const out = new Uint8Array(SQUARES * PLANES);
    const missing = HISTORY - this.history.length;
    for (let slot = 0; slot < HISTORY; slot++) {
      const board = this.history[Math.max(0, slot - missing)] as Uint8Array;
      for (let square = 0; square < SQUARES; square++) out.set(board.subarray(square * KINDS, (square + 1) * KINDS), square * PLANES + slot * KINDS);
    }
    return out;
  }

  /** The legal moves with their number in the network. */
  get moves(): readonly { uci: string; san: string; index: number }[] {
    return (this.legal ??= this.list());
  }
  private legal: { uci: string; san: string; index: number }[] | undefined;

  private list() {
    const { pos } = this;
    const moves: NormalMove[] = [];
    for (const [from, targets] of pos.allDests()) {
      const pawn = pos.board.pawn.has(from);
      for (const to of targets) {
        if (pawn && (squareRank(to) === 0 || squareRank(to) === 7)) moves.push(...PROMOTIONS.map((promotion) => ({ from, to, promotion })));
        else moves.push({ from, to });
      }
    }
    return moves.map((move) => {
      const castles = pos.board.king.has(move.from) && pos.board[pos.turn].has(move.to);
      const own = castles ? { from: move.from, to: move.from + (move.to > move.from ? 2 : -2) } : move;
      return { uci: makeUci(own), san: makeSan(pos, move), index: this.index(own) };
    });
  }

  private index({ from, to, promotion }: NormalMove): number {
    if (promotion) return SQUARES * SQUARES + squareFile(from) * 32 + squareFile(to) * 4 + PROMOTIONS.indexOf(promotion);
    return seen(this.pos, from) * SQUARES + seen(this.pos, to);
  }

  /** `scores` belong to `moves`. Most likely move first. */
  chances(scores: Float32Array): Chance[] {
    const moves = this.moves.map((move, i) => ({ ...move, score: scores[i] as number }));
    const highest = moves.reduce((max, { score }) => Math.max(max, score), -Infinity);
    const weights = moves.map(({ score }) => Math.exp(score - highest));
    const total = weights.reduce((a, b) => a + b, 0);
    return moves.map(({ uci, san }, i) => ({ uci, san, percent: ((weights[i] as number) / total) * 100 })).sort((a, b) => b.percent - a.percent);
  }
}

/** One of twelve kinds per square: own pawn to king, then the opponent's, seen from the side to move. */
function kinds(pos: Position): Uint8Array {
  const out = new Uint8Array(SQUARES * KINDS);
  for (const role of ROLES) {
    for (const square of pos.board[role]) out[seen(pos, square) * KINDS + PIECES.indexOf(role) + (pos.board[pos.turn].has(square) ? 0 : KINDS / 2)] = 1;
  }
  return out;
}
