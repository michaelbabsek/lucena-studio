import { describe, expect, it } from "vitest";
import { type Line, type RatingLine, type Speed, leading, mainLine, meetings, movetext, pointsOf, scoreOf, shortName, spots, ticks } from "./players-data";

const line = (san: string, games: number, children: Line[] = [], gain = 0): Line => ({
  san,
  uci: san,
  fen: `${san} ${children.map((c) => c.san).join()}`,
  name: null,
  eco: null,
  games,
  win: games,
  draw: 0,
  loss: 0,
  rated: games,
  expected: 0.5,
  gain,
  performance: 2000,
  children,
});

describe("numbers", () => {
  it("writes points like a crosstable", () => {
    expect([pointsOf(3, 1), pointsOf(0, 1), pointsOf(0, 0), pointsOf(1, 2)]).toEqual(["3½", "½", "0", "2"]);
  });
  it("ignores unfinished games in the score", () => {
    expect(scoreOf({ win: 1, draw: 1, loss: 0 })).toBe(0.75);
    expect(scoreOf({ win: 0, draw: 0, loss: 0 })).toBeNull();
  });
  it("encloses the data with round axis values", () => {
    expect(ticks(2699, 2798)).toEqual([2675, 2700, 2725, 2750, 2775, 2800]);
    const flat = ticks(1500, 1500);
    expect(flat[0]).toBeLessThanOrEqual(1500);
    expect(flat.at(-1)).toBeGreaterThan(1500);
  });
});

describe("opening tree", () => {
  it("names a variation without repeating the family", () => {
    expect(shortName("Sicilian Defense: Najdorf Variation", "Sicilian Defense: Open")).toBe("Najdorf Variation");
    expect(shortName("French Defense", "King's Pawn Game")).toBe("French Defense");
    expect(shortName("Sicilian Defense", "Sicilian Defense")).toBeNull();
  });
  it("follows the main line until too few games are left", () => {
    const tree = line("e4", 50, [line("c5", 30, [line("Nf3", 20, [line("d6", 2)])]), line("e5", 20)]);
    expect(mainLine(tree).map((l) => l.san)).toEqual(["e4", "c5", "Nf3"]);
    expect(movetext(["e4", "c5", "Nf3"])).toBe("1. e4 c5 2. Nf3");
  });
  it("finds weak spots only after the player's own moves, one per line", () => {
    const tree = [line("e4", 40, [line("c5", 20, [line("Nf3", 20, [line("d6", 9, [], -0.2)], -0.3)], -0.1), line("e5", 6, [], 0.2), line("c6", 4, [], -0.5)], -0.2)];
    expect(spots(tree, "black", -1).map((s) => s.sans.join(" "))).toEqual(["e4 c5 Nf3 d6"]);
    expect(spots(tree, "black", 1).map((s) => s.line.san)).toEqual(["e5"]);
  });
  it("multiplies the choices of both players", () => {
    const white = [line("e4", 60, [line("c5", 10), line("e5", 50)]), line("d4", 40, [line("d5", 40)])];
    const black = [line("e4", 10, [line("c5", 8), line("e5", 2)]), line("d4", 10, [line("Nf6", 10)])];
    const found = meetings(white, black, 2);
    expect(found.map((m) => m.sans.join(" "))).toEqual(["e4 c5", "e4 e5"]);
    expect(found[0]?.share).toBeCloseTo(0.48);
  });
});

it("leads with classical chess unless it is a side note", () => {
  const of = (speed: Speed, games: number): RatingLine => ({ speed, peak: { elo: 2000, date: "2026" }, points: [{ date: "2026-01-01", elo: 2000, games }] });
  expect(leading([of("classical", 30), of("blitz", 70)])).toBe("classical");
  expect(leading([of("classical", 3), of("blitz", 70)])).toBe("blitz");
  expect(leading([])).toBeUndefined();
});
