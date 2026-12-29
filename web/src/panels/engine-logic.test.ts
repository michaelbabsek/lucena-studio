import { expect, it } from "vitest";
import { START_FEN, emptyTree, play } from "@/lib/game";
import { NO_GPU } from "@/engines/gpu";
import { NO_THREADS } from "@/engines/session";
import { countMoves, curve, errorKind, fenAfter, lastMove, outcomeOf, placePreview, threatFen } from "./engine-logic";

it("knows finished games", () => {
  expect(outcomeOf(START_FEN)).toBeNull();
  expect(outcomeOf(fenAfter(START_FEN, ["f2f3", "e7e5", "g2g4", "d8h4"]))).toBe("blackMates");
  expect(outcomeOf("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")).toBe("stalemate");
  expect(outcomeOf("7k/8/6K1/8/8/8/8/8 b - - 0 1")).toBe("material");
  expect(countMoves(START_FEN)).toBe(20);
});

it("turns the position around only when that is legal", () => {
  const open = fenAfter(START_FEN, ["e2e4"]);
  expect(threatFen(open)).toBe("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1");
  expect(threatFen(fenAfter(START_FEN, ["e2e4", "f7f6", "d2d4", "g7g5", "d1h5"]))).toBeNull();
  expect(threatFen("4k3/8/8/8/8/8/4q3/4K3 w - - 0 1")).toBeNull();
});

it("names the last move", () => {
  const one = play(emptyTree(), [], "g1f3")!;
  const two = play(one.tree, one.path, "g8f6")!;
  expect(lastMove(two.tree, [])).toBeNull();
  expect(lastMove(two.tree, one.path)).toEqual({ label: "1.", san: "Nf3" });
  expect(lastMove(two.tree, two.path)).toEqual({ label: "1…", san: "Nf6" });
});

it("keeps the preview board inside the window and off the move", () => {
  for (const [width, height] of [[300, 220], [380, 260], [900, 180], [500, 700]] as const)
    for (const top of [40, 80, 140])
      for (const left of [70, width - 40]) {
        const p = placePreview({ width, height }, { left, top, bottom: top + 20 });
        expect(p.size).toBeGreaterThan(90);
        expect(p.left).toBeGreaterThanOrEqual(0);
        expect(p.top).toBeGreaterThanOrEqual(0);
        expect(p.left + p.size).toBeLessThanOrEqual(width);
        expect(p.top + p.size).toBeLessThanOrEqual(height);
        const covers = p.left < left + 30 && p.left + p.size > left && p.top < top + 20 && p.top + p.size > top;
        expect(covers).toBe(false);
      }
});

it("draws the curve with zero always visible", () => {
  const { points, zero } = curve([{ depth: 1, cp: 50, mate: null }, { depth: 11, cp: null, mate: 3 }], 105, 20);
  expect(points.map(([x]) => x)).toEqual([2, 102]);
  expect(points[1]![1]).toBeLessThan(points[0]![1]);
  expect(zero).toBeGreaterThan(points[0]![1]);
  expect(zero).toBeLessThanOrEqual(20);
});

it("sorts errors", () => {
  expect(["too many engines are running", "engine stopped unexpectedly", "engine failed: no file", "illegal move x", NO_GPU, NO_THREADS].map(errorKind)).toEqual(["busy", "crashed", "start", "other", "graphics", "threads"]);
});
