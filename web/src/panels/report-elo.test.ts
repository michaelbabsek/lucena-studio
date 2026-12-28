import { expect, it } from "vitest";
import { bestLevel, estimate, strength } from "./report-elo";

const LEVELS = [1000, 1500, 2000];
const none = { middlegame: null, endgame: null };

it("finds the level that plays a move most often", () => {
  expect(bestLevel([10, 30, 20])).toBe(1);
  // Forced moves, and moves that nobody plays, say nothing.
  expect(bestLevel([100, 100, 100])).toBeNull();
  expect(bestLevel([0, 0, 0])).toBeNull();
  expect(bestLevel([])).toBeNull();
});

const [weak, strong, forced] = [[30, 20, 10], [10, 20, 30], [100, 100, 100]];
const times = (n: number, move: number[]) => Array.from({ length: n }, () => move);

it("finds the strength that explains all moves together", () => {
  expect(strength(times(30, strong), LEVELS)?.elo).toBeGreaterThan(1900);
  expect(strength(times(30, weak), LEVELS)?.elo).toBeLessThan(1100);
  expect(strength([...times(10, weak), ...times(10, strong)], LEVELS)?.elo).toBe(1500);
  // One telling move counts more than several that every level plays about as often.
  const even = [31, 30, 30];
  expect(strength([...times(6, even), [1, 10, 60]], LEVELS)?.elo).toBeGreaterThan(1600);
});

it("becomes surer with more moves", () => {
  const width = (n: number) => {
    const [low, high] = strength(times(n, [20, 25, 24]), [1000, 1200, 1400, 1600, 1800].slice(0, 3))?.range ?? [0, 0];
    return high - low;
  };
  expect(width(200)).toBeLessThan(width(6));
  const few = strength(times(5, [28, 30, 32]), LEVELS);
  expect(few?.elo).toBeLessThan(strength(times(60, [28, 30, 32]), LEVELS)?.elo ?? 0);
  // The range never leaves the levels of the network.
  expect(strength(times(60, strong), LEVELS)?.range[1]).toBe(2000);
});

it("judges both players on their own moves and ignores forced ones", () => {
  const plies = Array.from({ length: 20 }, (_, i) => (i % 2 ? strong : weak));
  const game = estimate([...plies, forced], LEVELS, "white", none);
  expect(game.white.moves).toBe(10);
  expect(game.white.all?.elo).toBe(strength(times(10, weak), LEVELS)?.elo);
  expect(game.black.all?.elo).toBe(strength(times(10, strong), LEVELS)?.elo);
  // Black begins in a position that was set up.
  expect(estimate(plies, LEVELS, "black", none).black).toEqual(game.white);
});

it("gives no number for a few moves and splits the phases", () => {
  expect(estimate(times(8, strong), LEVELS, "white", none).white).toMatchObject({ all: null, moves: 4 });
  const { phases } = estimate([...times(12, weak), ...times(12, strong)], LEVELS, "white", { middlegame: 12, endgame: null }).white;
  expect(phases.opening?.elo).toBeLessThan(1500);
  expect(phases.middlegame?.elo).toBeGreaterThan(1500);
  expect(phases.endgame).toBeNull();
  // An unfinished analysis has gaps.
  expect(estimate([undefined, strong], LEVELS, "white", none).white.moves).toBe(0);
});
