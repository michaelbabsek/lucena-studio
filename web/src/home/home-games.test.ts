import { afterEach, expect, it, vi } from "vitest";
import { type GameRow, api } from "@/lib/api";
import { loadShelf } from "./home-games";

afterEach(() => vi.restoreAllMocks());

it("knows the classics by their mark, not by the name of the folder", async () => {
  const row = (id: number, collection: number): GameRow => ({
    id, collection, white: "A", black: "B", whiteElo: null, blackElo: null, result: "1-0", date: "", event: "", eco: "", plies: 1, annotated: false,
  });
  vi.spyOn(api, "collections").mockResolvedValue([
    { id: 1, name: "Classics", parent: null, games: 1, sample: false },
    { id: 2, name: "Klassiker", parent: null, games: 1, sample: true },
  ]);
  vi.spyOn(api, "games").mockImplementation(async ({ filter }) => ({ total: 1, games: [filter.collection ? row(7, 2) : row(3, 1)] }));
  vi.spyOn(api, "pgn").mockResolvedValue("1. e4 1-0");
  const shelf = await loadShelf();
  expect(shelf.classics.map((s) => s.row.id)).toEqual([7]);
  expect(shelf.recent.map((g) => g.id)).toEqual([3]);
});
