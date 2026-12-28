import { afterEach, expect, it, vi } from "vitest";
import { type Collection, type ListedGame, api } from "@/lib/api";
import { clean, fileName, filterWords, parseDate } from "./games-filters";
import { type Query, fetchRefs } from "./games-rows";
import { ALL, NONE, countSelected, isSelected, mark, toggle } from "./games-selection";
import { allMine, batchIds, exportBatch } from "./games-transfer";
import { sidedView, sortFor } from "./games-view";
import { buildTree, flatten } from "./library-tree";

const query: Query = { source: "lichess", filter: { player: "x" }, sort: "elo", descending: true };
const ref = (id: number, source = "lichess") => ({ source, id });
const tally = { win: 0, draw: 0, loss: 0 };
const row = (id: number, source = "lichess"): ListedGame => ({ source, side: null, speed: null, round: "", id, collection: 1, white: "", black: "", whiteElo: null, blackElo: null, result: "*", date: "", event: "", eco: "", plies: 0, annotated: false });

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

it("makes file names that are readable and safe", () => {
  expect(fileName("Broadcasts 2026", ...filterWords({ player: "Müller, Jörg", result: "win", eco: "B90", from: "2026", to: "2026" }))).toBe("broadcasts-2026-muller-jorg-win-b90-2026.pgn");
  expect(fileName("../..\\", undefined)).toBe("lucena.pgn");
  expect(fileName("a".repeat(300))).toHaveLength(84);
});

it("selects everything without a list and remembers exceptions", () => {
  const some = mark(toggle(NONE, ref(1)), [ref(2), ref(3)], true);
  expect([countSelected(some, 100), isSelected(some, ref(2)), isSelected(some, ref(4))]).toEqual([3, true, false]);
  const most = mark(ALL, [ref(7), ref(8)], false);
  expect([countSelected(most, 100), isSelected(most, ref(7)), isSelected(most, ref(9))]).toEqual([98, false, true]);
  expect(countSelected(toggle(most, ref(7)), 100)).toBe(99);
  expect(mark(most, [ref(7), ref(8), ref(9)], true).games.size).toBe(0);
});

it("tells games with the same number in two databases apart", () => {
  const one = toggle(NONE, ref(1, "mine"));
  expect([isSelected(one, ref(1, "mine")), isSelected(one, ref(1))]).toEqual([true, false]);
  expect(countSelected(toggle(one, ref(1)), 9)).toBe(2);
  expect(countSelected(toggle(one, row(1, "mine")), 9)).toBe(0);
});

it("collects games over several requests in list order", async () => {
  const games = vi.spyOn(api, "games").mockImplementation(async ({ offset, limit }) => {
    // Later pages answer first.
    await new Promise((resolve) => setTimeout(resolve, 20 - offset / 200));
    return { total: 2500, tally, games: Array.from({ length: limit }, (_, i) => row(offset + i)) };
  });
  expect(await fetchRefs(query, 100, 2500)).toEqual(Array.from({ length: 2400 }, (_, i) => ref(i + 100)));
  expect(games).toHaveBeenCalledTimes(3);
  const ids = await batchIds({ query, selection: mark(ALL, [ref(0), ref(2499)], false), total: 2500 });
  expect([ids.length, ids[0], ids.at(-1)]).toEqual([2498, 1, 2498]);
});

it("moves only what is the user's own, and exports across databases", async () => {
  const who = [{ source: "mine", name: "Tal" }, { source: "lichess", name: "tal" }];
  const person: Query = { who, filter: { eco: "B9" }, sort: "date", descending: true };
  const batch = { query: person, selection: mark(NONE, [ref(1, "mine"), ref(1)], true), total: 5 };
  expect(allMine(batch)).toBe(false);
  expect(allMine({ ...batch, selection: mark(NONE, [ref(1, "mine")], true) })).toBe(true);
  expect(allMine({ ...batch, selection: ALL })).toBe(false);
  expect(allMine({ ...batch, query: { ...person, who: who.slice(0, 1) }, selection: ALL })).toBe(true);
  expect([allMine({ ...batch, query }), allMine({ ...batch, query: { ...query, source: "mine", who: undefined } })]).toEqual([false, true]);

  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined }));
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  const send = vi.spyOn(api, "exportGames").mockResolvedValue(new Blob());
  await exportBatch(batch, "x.pgn");
  expect(send).toHaveBeenLastCalledWith({ refs: [["mine", 1], ["lichess", 1]] });
  await exportBatch({ ...batch, selection: ALL }, "x.pgn");
  expect(send).toHaveBeenLastCalledWith({ who, filter: { eco: "B9" } });
  await exportBatch({ query, selection: ALL, total: 5 }, "x.pgn");
  expect(send).toHaveBeenLastCalledWith({ source: "lichess", filter: { player: "x" } });
});

it("sees a game from the side the list is about", () => {
  const game = { ...row(1), white: "Tal", black: "Botvinnik", whiteElo: 2600, blackElo: 2700, result: "0-1" };
  expect(sidedView(game)).toBeNull();
  expect(sidedView({ ...game, side: "white" })).toEqual({ side: "white", opponent: "Botvinnik", opponentElo: 2700, ownElo: 2600, outcome: "loss" });
  expect(sidedView({ ...game, side: "black" })).toEqual({ side: "black", opponent: "Tal", opponentElo: 2600, ownElo: 2700, outcome: "win" });
  expect([sidedView({ ...game, side: "black", result: "1/2-1/2" })?.outcome, sidedView({ ...game, side: "black", result: "*" })?.outcome]).toEqual(["draw", null]);
  expect([sortFor("whiteElo", true), sortFor("opponent", false), sortFor("date", true)]).toEqual(["opponentElo", "white", "date"]);
});

it("builds the folder tree with totals", () => {
  const folder = (id: number, name: string, parent: number | null, games: number): Collection => ({ sample: false, id, name, parent, games });
  const tree = buildTree([folder(1, "My games", null, 5), folder(2, "Rapid", 1, 7), folder(3, "Club 10", 2, 1), folder(4, "Club 9", 2, 2), folder(5, "Lost", 99, 4)]);
  expect(flatten(tree).map((n) => [n.name, n.depth, n.total])).toEqual([["Lost", 0, 4], ["My games", 0, 15], ["Rapid", 1, 10], ["Club 9", 2, 2], ["Club 10", 2, 1]]);
});
