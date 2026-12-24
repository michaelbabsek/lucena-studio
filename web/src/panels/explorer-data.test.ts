import { describe, expect, it } from "vitest";
import { filterOf, lastWithGames, withFilter } from "./explorer-data";

describe("filters per database", () => {
  it("keeps the filters of other databases and drops cleared fields", () => {
    const options = withFilter({ compare: "mine", "mine.player": "Me" }, "broadcasts", { minElo: 2500, from: "2020" });
    expect(filterOf(options, "broadcasts")).toEqual({ minElo: 2500, from: "2020" });
    expect(filterOf(options, "mine")).toEqual({ player: "Me" });
    expect(withFilter(options, "broadcasts", { minElo: undefined, from: undefined })).toEqual({ compare: "mine", "mine.player": "Me" });
  });

  it("never filters the live masters", () => {
    expect(filterOf({ "masters.minElo": 2500 }, "masters")).toEqual({});
  });
});

describe("end of the database", () => {
  const line = Array.from({ length: 60 }, (_, i) => String(i));

  it("finds the last known position with few requests", async () => {
    for (const end of [0, 1, 17, 58]) {
      let asked = 0;
      expect(await lastWithGames(line, async (fen) => (asked++, Number(fen) <= end))).toBe(end);
      expect(asked).toBeLessThanOrEqual(7);
    }
  });

  it("has no answer when even the start is unknown", async () => {
    expect(await lastWithGames(line, async () => false)).toBeNull();
    expect(await lastWithGames(["0"], async () => true)).toBeNull();
  });
});
