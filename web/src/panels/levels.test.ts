import { describe, expect, it } from "vitest";
import { type Chances, type Choice, portrait, ranges, scale, shownMoves, spread, typicalMistakes } from "./levels-data";

const move = (uci: string, ...percent: number[]): Choice => ({ uci, san: uci, percent });

describe("moves by level", () => {
  const chances: Chances = {
    levels: [1100, 1500, 1900],
    moves: [move("good", 20, 40, 70), move("greedy", 50, 30, 10), move("slow", 5, 12, 9), move("odd", 3, 2, 1), move("best", 1, 1, 2)],
  };
  const judged = (uci: string, loss: number) => ({ uci, loss, cp: 0, mate: null });

  it("names the most frequent mistake of every level", () => {
    const verdict = { best: "best", moves: [judged("best", 0), judged("good", 2), judged("greedy", 22), judged("slow", 11)] };
    const found = (v: typeof verdict) => typicalMistakes(chances, v, "best").map((m) => [m.move.uci, ...m.at]);
    expect(found(verdict)).toEqual([["greedy", 0, 1, 2]]);
    expect(found({ ...verdict, moves: [judged("greedy", 3), judged("slow", 11)] })).toEqual([["slow", 0, 1, 2]]);
    expect(found({ ...verdict, moves: [judged("good", 6), judged("greedy", 22)] })).toEqual([["greedy", 0], ["good", 1, 2]]);
    // Hardly anyone plays "odd", so it is not typical.
    expect(found({ ...verdict, moves: [judged("odd", 40)] })).toEqual([]);
  });

  it("joins neighbouring levels", () => {
    expect(ranges([1100, 1200, 1300, 1400, 1500], [0, 2, 3, 4])).toBe("1100, 1300–1500");
  });

  it("never calls the best move a mistake", () => {
    expect(typicalMistakes(chances, { best: "greedy", moves: [judged("greedy", 30)] }, "greedy")).toEqual([]);
  });

  it("always shows the best move, however rare", () => {
    expect(shownMoves(chances.moves, ["best"], 3).map((m) => m.uci)).toEqual(["good", "greedy", "best"]);
    expect(shownMoves(chances.moves, [undefined], 6).map((m) => m.uci)).toEqual(["good", "greedy", "slow"]);
  });

  it("spreads labels inside the plot", () => {
    expect(spread([10, 12, 90], 15, 100)).toEqual([10, 25, 90]);
    expect(spread([98, 99, 100], 15, 100)).toEqual([70, 85, 100]);
    expect(spread([50, 10], 15, 100)).toEqual([50, 10]);
  });

  it("picks round axis steps", () => {
    expect(scale(13)).toEqual({ top: 20, ticks: [0, 10, 20] });
    expect(scale(41)).toEqual({ top: 60, ticks: [0, 30, 60] });
    expect(scale(97)).toEqual({ top: 100, ticks: [0, 50, 100] });
  });

  it("finds the level that predicts a side best", () => {
    const plies = Array.from({ length: 24 }, (_, i) => (i % 2 ? [40, 20, 5] : [10, 30, 60]));
    const game = { levels: chances.levels, plies };
    expect(portrait(game, 0, 1)).toEqual({ average: 30, similar: 2 });
    expect(portrait(game, 1, 1)).toEqual({ average: 20, similar: 0 });
    expect(portrait({ ...game, plies: plies.slice(0, 10) }, 0, 1)).toBeNull();
  });
});
