// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { Game } from "./position";

const game = (start?: string, moves = "") => Game.parse(start, moves.split(" ").filter(Boolean)) as Game;
const index = (g: Game, uci: string) => g.moves().find((m) => m.uci === uci)?.index;

test("games are checked", () => {
  expect(game(undefined, "e2e4 e7e5").moves()).toHaveLength(29);
  expect(game("8/P6k/8/8/8/8/8/K7 w - - 0 1", "a7a8q")).not.toBeNull();
  for (const [start, moves] of [[undefined, "e2e5"], [undefined, "x"], ["nonsense", ""], ["8/8/8/8/8/8/8/8 w - - 0 1", ""]] as const) expect(game(start, moves)).toBeNull();
});

test("a position looks the same from both sides", () => {
  const white = game("4k3/8/8/8/8/8/4P3/4K3 w - - 0 1");
  const black = game("4k3/4p3/8/8/8/8/8/4K3 b - - 0 1");
  expect(white.planes()).toEqual(black.planes());
  expect(white.planes().reduce((a, b) => a + b)).toBe(24);
  expect(index(white, "e2e4")).toBe(12 * 64 + 28);
  expect(index(black, "e7e5")).toBe(12 * 64 + 28);
  expect(index(game("4k3/8/8/8/8/8/7p/4K3 b - - 0 1"), "h2h1n")).toBe(4096 + 7 * 32 + 7 * 4 + 3);
});

test("only the last eight positions count, a short history begins with its oldest one", () => {
  /** In which of the eight positions the opponent has a pawn on that square, seen from the side to move there. */
  const pawn = (g: Game, square: number) => Array.from({ length: 8 }, (_, slot) => g.planes()[square * 96 + slot * 12 + 6]);
  expect(pawn(game(undefined, "e2e4"), 36)).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
  const there = "g1f3 g8f6 f3g1 f6g8 ";
  // White's pawn moved nine plies ago, so all eight positions have it, whenever Black was to move.
  expect(pawn(game(undefined, `e2e4 ${"g8f6 g1f3 f6g8 f3g1 ".repeat(2)}`), 36)).toEqual([0, 1, 0, 1, 0, 1, 0, 1]);
  expect(game(undefined, there.repeat(2)).planes()).toEqual(game(undefined, there.repeat(3)).planes());
});

test("castling is the king's own move", () => {
  const g = game("r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1");
  expect(g.moves().filter((m) => m.san.startsWith("O-O")).map((m) => [m.uci, m.san, m.index]).sort()).toEqual([["e8c8", "O-O-O", 4 * 64 + 2], ["e8g8", "O-O", 4 * 64 + 6]]);
  expect(game("r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1", "e8g8 e1c1")).not.toBeNull();
});

test("shares of the legal moves, most likely first", () => {
  const g = game("7k/8/8/8/8/8/8/K7 w - - 0 1");
  const scores = new Float32Array(64 * 64 + 256).fill(50);
  for (const [uci, score] of [["a1a2", 0], ["a1b1", Math.log(3)], ["a1b2", 0]] as const) scores[index(g, uci) as number] = score;
  const chances = g.chances(scores);
  expect(chances.map((c) => c.san)).toEqual(["Kb1", "Ka2", "Kb2"]);
  expect(chances[0]?.percent).toBeCloseTo(60);
});
