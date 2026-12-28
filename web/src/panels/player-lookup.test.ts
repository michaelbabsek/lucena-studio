import { beforeEach, expect, it, vi } from "vitest";
import { people } from "@/lib/people";
import { overlay, showOverlay } from "@/workspace/shortcuts";
import type { Found } from "./player-api";
import * as api from "./player-api";
import { lookUp, realName, theOnly } from "./player-lookup";
import * as window from "./player-open";

const found = (name: string, source = "broadcasts"): Found => ({ who: { source, name }, games: 1, elo: null, last: "" });
beforeEach(() => {
  people.set({ list: [], loaded: true });
  showOverlay(null);
});

it("knows people from engines, sides and missing names", () => {
  for (const name of ["Carlsen, Magnus", "Maia, Rui", "DrNykterstein", "Li", "Ding Liren", "Блок"]) expect(realName(name)).toBe(true);
  for (const name of ["", "?", "White", "Schwarz", "Du", "Stockfish 19", "Maia 3 79M (1500)", "Maia", "Lc0", "LCZero 0.33-dev", "Fry 0.2.0", "lichess AI level 5", "N.N."]) expect(realName(name)).toBe(false);
});

it("names one person only if it can be no other", () => {
  const two = [found("Berg, Anna"), found("Berg, Anna", "lichess"), found("Berg, Annabel")];
  expect(theOnly("berg, anna", two.slice(0, 1).concat(two.slice(2)))).toEqual([two[0]?.who]);
  expect(theOnly("Berg, Anna", two)).toBeUndefined();
  const who = two.slice(0, 2).map((f) => f.who);
  expect(theOnly("Berg, Anna", two, [{ who, pinned: false, seen: 1 }])).toEqual(who);
});

it("opens from the database of the game, and asks when several fit", async () => {
  const open = vi.spyOn(window, "openPlayer").mockReturnValue();
  const find = vi.spyOn(api, "findPeople").mockResolvedValue([found("Berg, Anna"), found("Berg, Anna", "lichess")]);
  await lookUp("Berg, Anna", "lichess");
  expect(open).toHaveBeenLastCalledWith([{ source: "lichess", name: "Berg, Anna" }]);
  expect(find).not.toHaveBeenCalled();
  await lookUp("Berg, Anna");
  expect(open).toHaveBeenCalledTimes(1);
  expect(overlay.get()).toMatchObject({ open: "palette", players: true, query: "Berg, Anna" });
});
