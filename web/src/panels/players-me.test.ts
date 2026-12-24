import { afterEach, expect, test, vi } from "vitest";
import { api } from "@/lib/api";
import { ownNames } from "./players-me";

afterEach(() => vi.restoreAllMocks());

test("starts with the name that has most games and leaves out unused ones", async () => {
  const games: Record<string, number> = { '"misha"': 40, '"Tal, Mihail"': 7 };
  vi.spyOn(api, "games").mockImplementation(({ filter }) => Promise.resolve({ total: games[filter.player ?? ""] ?? 0, games: [] }));
  expect(await ownNames(["Tal, Mihail", "nobody", "misha"])).toEqual(["misha", "Tal, Mihail"]);
  expect(await ownNames([])).toEqual([]);
});
