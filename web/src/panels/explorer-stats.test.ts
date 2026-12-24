import { describe, expect, it } from "vitest";
import type { Explorer, MoveStat } from "@/lib/api";
import { compare, fold, percentages, score, sortRows, standout, sum } from "./explorer-stats";

const move = (san: string, white: number, draws: number, black: number, averageElo: number | null = null): MoveStat => ({ san, uci: san, white, draws, black, averageElo });
const data = (...moves: MoveStat[]): Explorer => ({ total: moves.reduce((n, m) => n + m.white + m.draws + m.black, 0), moves, games: [] });

describe("explorer numbers", () => {
  it("rounds percentages so that they add up to 100", () => {
    expect(percentages({ white: 1, draws: 1, black: 1 })).toEqual([34, 33, 33]);
    expect(percentages({ white: 995, draws: 4, black: 1 })).toEqual([100, 0, 0]);
    expect(percentages({ white: 0, draws: 0, black: 0 })).toEqual([0, 0, 0]);
  });

  it("scores for the side to move and weights the average rating by games", () => {
    expect(score({ white: 6, draws: 2, black: 2 }, "white")).toBeCloseTo(0.7);
    expect(score({ white: 6, draws: 2, black: 2 }, "black")).toBeCloseTo(0.3);
    expect(sum([move("e4", 3, 0, 0, 2000), move("d4", 0, 0, 1, 2400), move("a3", 5, 0, 0)]).averageElo).toBe(2100);
  });

  it("folds rare moves but never a single one", () => {
    const rows = [0.4, 0.3, 0.1, 0.1, 0.05, 0.04, 0.005, 0.005].map((share) => ({ share }));
    expect(fold(rows, (r) => r.share)).toEqual({ main: rows.slice(0, 6), rest: rows.slice(6) });
    expect(fold(rows.slice(0, 7), (r) => r.share).rest).toEqual([]);
  });

  it("sorts unknown values last in both directions", () => {
    const rows = [null, 1, 3, 2];
    expect(sortRows(rows, (r) => r, true)).toEqual([3, 2, 1, null]);
    expect(sortRows(rows, (r) => r, false)).toEqual([1, 2, 3, null]);
  });
});

describe("comparison", () => {
  const masters = data(move("e4", 400, 400, 200), move("d4", 400, 400, 200));

  it("joins moves that only one side knows", () => {
    const pairs = compare(data(move("e4", 1, 0, 0), move("b4", 0, 0, 1)), masters, "white");
    expect(pairs.map((p) => [p.san, p.a?.games, p.b?.games, p.points === null])).toEqual([
      ["e4", 1, 1000, false],
      ["b4", 1, undefined, true],
      ["d4", undefined, 1000, true],
    ]);
  });

  it("reports only differences that chance does not explain", () => {
    const few = compare(data(move("e4", 2, 0, 1), move("d4", 1, 0, 0)), masters, "white");
    expect(standout(few)).toBeUndefined();
    const many = compare(data(move("e4", 20, 20, 140), move("d4", 10, 10, 0)), masters, "white");
    expect(standout(many)).toMatchObject({ san: "e4", pointsStand: true });
    expect(many[0]?.share).toBeCloseTo(0.4);
  });

  it("stays quiet when a side has no games", () => {
    expect(compare(data(), masters, "white").every((p) => !p.shareStands && !p.pointsStand)).toBe(true);
    expect(compare(data(), data(), "white")).toEqual([]);
  });
});
