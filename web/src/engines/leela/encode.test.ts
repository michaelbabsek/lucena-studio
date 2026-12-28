import { Chess } from "chessops/chess";
import { parseFen } from "chessops/fen";
import { makeSquare, parseUci } from "chessops/util";
import { describe, expect, it } from "vitest";
import { encode } from "./encode";
import { moveCodes, POLICY_SIZE, policyIndex } from "./policy";

const position = (fen: string) => Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
function play(from: Chess, ...moves: string[]): Chess[] {
  const history = [from];
  for (const move of moves) {
    const next = history.at(-1)!.clone();
    next.play(parseUci(move)!);
    history.push(next);
  }
  return history;
}
const index = (pos: Chess, move: string) => policyIndex(pos, parseUci(move)!);
/** The squares of a plane that are set, as the side to move sees them. */
const squares = (planes: Float32Array, plane: number) =>
  [...planes.subarray(plane * 64, plane * 64 + 64)].flatMap((value, square) => (value ? [makeSquare(square)] : []));
const constant = (planes: Float32Array, plane: number) => {
  const values = new Set(planes.subarray(plane * 64, plane * 64 + 64));
  return values.size === 1 ? [...values][0] : undefined;
};

// The places come from kMoveStrs in encoder.cc of Lc0.
describe("moves of the network", () => {
  it("has the places of Lc0", () => {
    const start = Chess.default();
    expect(index(start, "b1c3")).toBe(36);
    expect(index(start, "g1f3")).toBe(159);
    expect(index(start, "e2e4")).toBe(322);
    expect(new Set(moveCodes).size).toBe(POLICY_SIZE);
  });

  it("turns the board for black", () => {
    const [, black] = play(Chess.default(), "e2e4");
    expect(index(black!, "e7e5")).toBe(322);
    expect(index(black!, "g8f6")).toBe(159);
  });

  it("writes castling as the king taking the rook", () => {
    const pos = position("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
    expect(moveCodes[index(pos, "e1g1")]).toBe(4 | (7 << 6));
    expect(index(pos, "e1h1")).toBe(index(pos, "e1g1"));
    expect(moveCodes[index(pos, "e1c1")]).toBe(4 | (0 << 6));
  });

  it("knows promotions", () => {
    const white = position("1n5k/P7/8/8/8/8/7p/K5N1 w - - 0 1");
    expect(["a7a8q", "a7a8r", "a7a8b", "a7b8q"].map((move) => index(white, move))).toEqual([1792, 1793, 1794, 1795]);
    expect(moveCodes[index(white, "a7a8n")]).toBe(48 | (56 << 6));
    const black = position("1n5k/P7/8/8/8/8/7p/K5N1 b - - 0 1");
    expect(index(black, "h2h1b")).toBe(POLICY_SIZE - 1);
    expect(index(black, "h2g1q")).toBe(POLICY_SIZE - 6);
  });
});

describe("planes of a position", () => {
  it("shows the start without a past", () => {
    const planes = encode([Chess.default()]);
    expect(planes).toHaveLength(112 * 64);
    expect(squares(planes, 5)).toEqual(["e1"]);
    expect(squares(planes, 11)).toEqual(["e8"]);
    expect(planes.subarray(13 * 64, 104 * 64).every((value) => value === 0)).toBe(true);
    expect([104, 105, 106, 107, 108, 109, 110, 111].map((plane) => constant(planes, plane))).toEqual([1, 1, 1, 1, 0, 0, 0, 1]);
  });

  it("shows black's view, with the past in the same view", () => {
    const planes = encode(play(Chess.default(), "e2e4"));
    expect(squares(planes, 6)).toContain("e5");
    expect(squares(planes, 13 + 6)).toContain("e7");
    expect(squares(planes, 26)).toEqual([]);
    expect(constant(planes, 108)).toBe(1);
  });

  it("repeats a position without a past, before a pawn's double step", () => {
    const pos = position("rnbqkbnr/1pp1pppp/p7/3pP3/8/8/PPPP1PPP/RNBQKBNR w Kq d6 0 3");
    const planes = encode([pos]);
    expect(squares(planes, 6)).toContain("d5");
    for (const i of [1, 7]) {
      expect(squares(planes, i * 13 + 6)).toContain("d7");
      expect(squares(planes, i * 13 + 6)).not.toContain("d5");
    }
    expect([104, 105, 106, 107].map((plane) => constant(planes, plane))).toEqual([0, 1, 1, 0]);
    const waiting = position("4k3/8/8/8/8/8/8/4K2R w K - 12 30");
    expect(constant(encode([waiting]), 109)).toBe(12);
  });

  it("marks repeated positions, found or given", () => {
    const history = play(Chess.default(), "g1f3", "g8f6", "f3g1", "f6g8", "g1f3");
    const planes = encode(history);
    expect([0, 1, 2, 3].map((i) => constant(planes, i * 13 + 12))).toEqual([1, 1, 0, 0]);
    expect(encode(history, [0, 0, 0, 0, 1, 1])).toEqual(planes);
  });
});
