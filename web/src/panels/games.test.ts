import { afterEach, expect, it, vi } from "vitest";
import { type Collection, api } from "@/lib/api";
import { chips, clean, fileName, filterWords, parseDate } from "./games-filters";
import { fetchIds } from "./games-rows";
import { ALL, NONE, countSelected, isSelected, mark, toggle } from "./games-selection";
import { batchIds } from "./games-transfer";
import { buildTree, flatten } from "./library-tree";

const query = { source: "lichess", filter: { player: "x" }, sort: "elo", descending: true } as const;
const row = (id: number) => ({ id, collection: 1, white: "", black: "", whiteElo: null, blackElo: null, result: "*", date: "", event: "", eco: "", plies: 0, annotated: false });

afterEach(() => vi.restoreAllMocks());

it("reads dates the way people write them", () => {
  for (const [typed, iso] of [["2026", "2026"], ["2026-3", "2026-03"], ["2026.03.05", "2026-03-05"], ["5.3.2026", "2026-03-05"], ["03/2026", "2026-03"]]) expect(parseDate(typed!)).toBe(iso);
  for (const typed of ["26", "2026-13", "32.1.2026", "1.2.3.2026", "2026-", "soon"]) expect(parseDate(typed)).toBeNull();
});

it("drops filters that need a player together with the player", () => {
  expect(clean({ player: "", color: "white", result: "win", eco: "", annotated: false, minElo: 0 })).toEqual({ minElo: 0 });
  expect(clean({ minElo: 1800, eloOf: "opponent" })).toEqual({ minElo: 1800 });
  expect(clean({ player: "Tal", minElo: 1800, eloOf: "opponent" })).toEqual({ player: "Tal", minElo: 1800, eloOf: "opponent" });
  expect(clean({ minElo: 1800, eloOf: "any" })).toEqual({ minElo: 1800, eloOf: "any" });
  expect(clean({ minElo: 1800 }, true)).toEqual({ minElo: 1800, eloOf: "opponent" });
  expect(clean({ maxElo: 1800, eloOf: "own" }, true)).toEqual({ maxElo: 1800, eloOf: "own" });
  expect(clean({ eloOf: "any" }, true)).toEqual({});
  expect(clean({ result: "1/2-1/2", color: "black" })).toEqual({ result: "1/2-1/2" });
  expect(clean({ player: "Tal", color: "black", result: "loss" })).toEqual({ player: "Tal", color: "black", result: "loss" });
});

it("shows one chip per idea and knows what removing it clears", () => {
  const list = chips({ collection: 3, player: "Tal", color: "black", minElo: 2400, maxElo: 2600, to: "1960", minMoves: 40, maxMoves: 40, fen: "f" }, (d) => `<${d}>`);
  expect(list.map((c) => [c.key, Object.values(c.vars)[0]])).toEqual([
    ["games.chipBlack", "Tal"],
    ["games.chipElo", "2400–2600"],
    ["games.chipDateTo", "<1960>"],
    ["games.chipMoves", "40"],
    ["games.chipFen", undefined],
  ]);
  expect(list[1]?.clears).toEqual(["minElo", "maxElo", "eloOf"]);
});

it("makes file names that are readable and safe", () => {
  expect(fileName("Broadcasts 2026", ...filterWords({ player: "Müller, Jörg", result: "win", eco: "B90", from: "2026", to: "2026" }))).toBe("broadcasts-2026-muller-jorg-win-b90-2026.pgn");
  expect(fileName("../..\\", undefined)).toBe("lucena.pgn");
  expect(fileName("a".repeat(300))).toHaveLength(84);
});

it("selects everything without a list and remembers exceptions", () => {
  const some = mark(toggle(NONE, 1), [2, 3], true);
  expect([countSelected(some, 100), isSelected(some, 2), isSelected(some, 4)]).toEqual([3, true, false]);
  const most = mark(ALL, [7, 8], false);
  expect([countSelected(most, 100), isSelected(most, 7), isSelected(most, 9)]).toEqual([98, false, true]);
  expect(countSelected(toggle(most, 7), 100)).toBe(99);
  expect(mark(most, [7, 8, 9], true).ids.size).toBe(0);
});

it("collects ids over several requests in list order", async () => {
  const games = vi.spyOn(api, "games").mockImplementation(async ({ offset, limit }) => {
    // Later pages answer first.
    await new Promise((resolve) => setTimeout(resolve, 20 - offset / 200));
    return { total: 2500, games: Array.from({ length: limit }, (_, i) => row(offset + i)) };
  });
  expect(await fetchIds(query, 100, 2500)).toEqual(Array.from({ length: 2400 }, (_, i) => i + 100));
  expect(games).toHaveBeenCalledTimes(3);
  const ids = await batchIds({ query, selection: mark(ALL, [0, 2499], false), total: 2500 });
  expect([ids.length, ids[0], ids.at(-1)]).toEqual([2498, 1, 2498]);
});

it("builds the folder tree with totals", () => {
  const folder = (id: number, name: string, parent: number | null, games: number): Collection => ({ sample: false, id, name, parent, games });
  const tree = buildTree([folder(1, "My games", null, 5), folder(2, "Rapid", 1, 7), folder(3, "Club 10", 2, 1), folder(4, "Club 9", 2, 2), folder(5, "Lost", 99, 4)]);
  expect(flatten(tree).map((n) => [n.name, n.depth, n.total])).toEqual([["Lost", 0, 4], ["My games", 0, 15], ["Rapid", 1, 10], ["Club 9", 2, 2], ["Club 10", 2, 1]]);
});
