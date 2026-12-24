import { describe, expect, it } from "vitest";
import { START_FEN } from "@/lib/game";
import { type Atlas, type Branch, addedName, find, layout, lineTo, moveNumber, replay, scoreStep, share, shareStep } from "./atlas-tree";

const branch = (uci: string, games: Branch["games"], more: Partial<Branch> = {}): Branch => ({ uci, san: uci, games, children: [], ...more });

const atlas: Atlas = {
  games: [50, 30, 20],
  average: 55,
  other: 40,
  opening: null,
  children: [
    branch("e2e4", [30, 20, 10], {
      other: 4,
      opening: { eco: "B00", name: "King's Pawn Game" },
      children: [branch("c7c5", [10, 10, 10], { other: 4, opening: { eco: "B20", name: "Sicilian Defense" } }), branch("e7e5", [10, 5, 0], { other: 0 })],
    }),
    branch("d2d4", [15, 5, 5], { other: 36 }),
  ],
};

describe("layout", () => {
  const cells = layout(atlas);

  it("stacks siblings and keeps every cell inside its parent", () => {
    expect(cells.map((c) => [c.uci, c.depth, +c.top.toFixed(3), +c.height.toFixed(3)])).toEqual([
      ["e2e4", 0, 0, 0.6],
      ["c7c5", 1, 0, 0.3],
      ["e7e5", 1, 0.3, 0.15],
      ["d2d4", 0, 0.6, 0.25],
    ]);
    for (const c of cells) {
      const parent = cells[c.parent];
      if (parent) expect(c.top + c.height).toBeLessThanOrEqual(parent.top + parent.height + 1e-9);
    }
  });

  it("shares belong to the position before the move, names are inherited", () => {
    expect(cells.map((c) => c.share)).toEqual([0.6, 0.5, 0.25, 0.25]);
    expect(cells[0]?.otherShare).toBe(0.1);
    expect(cells[1]?.otherShare, "only four games got there").toBeNull();
    expect(cells[2]).toMatchObject({ name: "King's Pawn Game", eco: "B00", label: "" });
  });

  it("finds a line and walks back", () => {
    const cell = find(cells, ["e2e4", "e7e5"]);
    expect(cell?.index).toBe(2);
    expect(lineTo(cells, 2).map((c) => c.uci)).toEqual(["e2e4", "e7e5"]);
    expect(find(cells, ["d2d4", "e7e5"])).toBeUndefined();
    expect(layout({ ...atlas, games: [0, 0, 0], children: [] })).toEqual([]);
  });
});

it("names only what a move adds", () => {
  expect(addedName("Sicilian Defense: Najdorf Variation", "Sicilian Defense: Open")).toBe("Najdorf Variation");
  expect(addedName("Sicilian Defense: Najdorf Variation, English Attack", "Sicilian Defense: Najdorf Variation")).toBe("English Attack");
  expect(addedName("Sicilian Defense", "Sicilian Defense: Modern Variations")).toBe("");
  expect(addedName("Sicilian Defense", "King's Pawn Game")).toBe("Sicilian Defense");
  expect(addedName("Zukertort Opening", "")).toBe("Zukertort Opening");
});

it("colours follow the average and distrust few games", () => {
  const step = (results: Branch["games"]) => scoreStep({ results, games: results[0] + results[1] + results[2] }, 55);
  expect(step([550, 0, 450])).toBe(0);
  expect(step([700, 0, 300])).toBe(3);
  expect(step([400, 0, 600])).toBe(-3);
  expect(step([1, 0, 0])).toBe(1);
});

it("compares from the first database's point of view", () => {
  const cell = { share: 0.6, otherShare: 0.1 };
  expect([shareStep(cell, false), shareStep(cell, true)]).toEqual([3, -3]);
  expect(shareStep({ share: 0.6, otherShare: null }, false)).toBeNull();
});

it("numbers moves from any position", () => {
  expect([0, 1, 2].map((i) => moveNumber(START_FEN, i).label)).toEqual(["1.", "1…", "2."]);
  const black = "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2";
  expect([0, 1].map((i) => moveNumber(black, i))).toEqual([
    { label: "2…", white: false },
    { label: "3.", white: true },
  ]);
});

it("replays castling and stops at illegal moves", () => {
  const line = ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "f8c5", "e1g1"];
  expect(replay(START_FEN, line).at(-1)?.san).toBe("O-O");
  expect(replay(START_FEN, ["e2e4", "e2e4"])).toHaveLength(1);
});

it("does not round rare moves to nothing", () => {
  expect([0, 0.001, 0.006, 1].map(share)).toEqual(["0 %", "<1 %", "1 %", "100 %"]);
});
