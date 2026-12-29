import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type GameTally, type ListedGame, api } from "@/lib/api";
import { encode, people } from "@/lib/people";
import { state } from "@/lib/state";
import GamesPanel from "./games";
import { GamesRecord, useRecord } from "./games-record";
import type { Query } from "./games-rows";
import { isOnePlayer, useGamesScope } from "./games-scope";
import * as store from "./player-filter-store";
import type { PanelParams } from "./types";

const jane = [{ source: "mine", name: "Doe, Jane" }, { source: "lichess", name: "jane" }];
const tally = { win: 3, draw: 0, loss: 2 };
const list = { total: 5, tally, games: [] };
let update: ReturnType<typeof vi.fn<(change: Partial<PanelParams>) => void>>;
const scopeOf = (options?: PanelParams["options"]) => renderHook(() => useGamesScope({ id: "w", params: { kind: "games", options }, update })).result;

beforeEach(() => {
  update = vi.fn();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  // jsdom has no layout: every window is this big, and scrolling does nothing.
  for (const side of ["clientWidth", "clientHeight"] as const) vi.spyOn(HTMLElement.prototype, side, "get").mockReturnValue(900);
  HTMLElement.prototype.scrollTo = () => undefined;
  vi.spyOn(api, "sources").mockResolvedValue([{ id: "lichess", name: "Lichess 2013", games: 900 }]);
  vi.spyOn(api, "collections").mockResolvedValue([]);
  people.set({ list: [], loaded: true });
  state.set({ selection: { source: "lichess", filter: {} } });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("shows the shared selection and changes it", async () => {
  state.set({ selection: { source: "lichess", filter: { minElo: 2400 } } });
  const scope = scopeOf({ sort: "opponentElo", descending: false });
  await waitFor(() => expect(scope.current.place).toBe("Lichess 2013"));
  expect(scope.current).toMatchObject({ of: { source: "lichess" }, sided: false, opponents: false, filtered: true, everything: 900, query: { source: "lichess", filter: { minElo: 2400 }, sort: "whiteElo", descending: false } });
  act(() => scope.current.setFilter({ player: '"Tal, Mikhail"', result: "win" }));
  expect(state.get().selection).toEqual({ source: "lichess", filter: { player: '"Tal, Mikhail"', result: "win" } });
  expect(scope.current).toMatchObject({ view: undefined, sided: true, opponents: true, query: { sort: "opponentElo" } });
});

it("shows own games like all others and keeps the folder when the filter goes", () => {
  state.set({ selection: { source: "mine", filter: { collection: 3, minElo: 2000 } } });
  const scope = scopeOf();
  expect(scope.current).toMatchObject({ view: undefined, sided: false, opponents: false, query: { filter: { collection: 3, minElo: 2000 } } });
  act(() => scope.current.clear());
  expect(state.get().selection.filter).toEqual({ collection: 3 });
  expect(scope.current.filtered).toBe(false);
});

it("shows a player with a filter of its own, whatever is selected elsewhere", () => {
  state.set({ selection: { source: "mine", filter: { eco: "A00" } } });
  const save = vi.spyOn(store, "savePlayerFilter").mockImplementation(() => undefined);
  const scope = scopeOf({ who: encode(jane), filter: JSON.stringify({ result: "win", player: "x", collection: 4 }) });
  expect(scope.current).toMatchObject({ who: jane, of: { who: jane }, view: "player", place: "Doe, Jane", filter: { result: "win" } });
  // The backend refuses `player` beside a person.
  expect(scope.current.query).toEqual({ who: jane, filter: { result: "win" }, sort: "date", descending: true });
  act(() => scope.current.setFilter({ result: "loss", minElo: 2000 }));
  expect(save).toHaveBeenCalledWith(jane, { result: "loss", minElo: 2000, eloOf: "opponent" });
  expect(state.get().selection.filter).toEqual({ eco: "A00" });
  act(() => scope.current.setSort("moves", true));
  expect(update).toHaveBeenLastCalledWith({ options: expect.objectContaining({ who: encode(jane), sort: "moves", descending: true }) });
});

it("knows when a filter can only mean one player", () => {
  expect(['"Tal, Mikhail"', "Tal", '"Tal";"Doe"', undefined].map((player) => isOnePlayer({ player }))).toEqual([true, false, false, false]);
});

it("asks for the record without the result, so that one can switch", async () => {
  const games = vi.spyOn(api, "games").mockResolvedValue(list);
  const query: Query = { who: jane, filter: { result: "win", eco: "B9" }, sort: "date", descending: true };
  const won: GameTally = { win: 3, draw: 0, loss: 0 };
  const { result, rerender } = renderHook(({ q }: { q: Query }) => useRecord(q, { tally: won, shown: JSON.stringify(query) }), { initialProps: { q: query } });
  await waitFor(() => expect(result.current).toEqual(tally));
  expect(games.mock.calls[0]?.[0]).toMatchObject({ who: jane, filter: { eco: "B9" } });
  expect(games.mock.calls[0]?.[0].filter).not.toHaveProperty("result");
  // The rows still belong to the won games: their record would say that nothing was lost.
  rerender({ q: { ...query, filter: { eco: "B9" } } });
  expect(result.current).toEqual(tally);
});

it("filters by a part of the record and lets go of it", () => {
  const onFilter = vi.fn();
  const { rerender } = render(<GamesRecord tally={tally} filter={{ eco: "B9" }} onFilter={onFilter} />);
  fireEvent.click(screen.getByRole("button", { name: "Won: 3" }));
  expect(onFilter).toHaveBeenLastCalledWith({ eco: "B9", result: "win" });
  expect((screen.getByRole("button", { name: "Draw: 0" }) as HTMLButtonElement).disabled).toBe(true);
  rerender(<GamesRecord tally={tally} filter={{ result: "loss" }} onFilter={onFilter} />);
  const lost = screen.getByRole("button", { name: "Lost: 2", pressed: true });
  fireEvent.click(lost);
  expect(onFilter).toHaveBeenLastCalledWith({ result: undefined });
});

it("offers one way out of an empty table", async () => {
  vi.spyOn(api, "games").mockResolvedValue({ total: 0, tally: { win: 0, draw: 0, loss: 0 }, games: [] });
  state.set({ selection: { source: "lichess", filter: { eco: "B9" } } });
  render(<GamesPanel id="w" params={{ kind: "games" }} update={update} />);
  expect(await screen.findByText("No matching games.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
  expect(state.get().selection.filter).toEqual({});
});

it("lists the games of a player across databases and offers for the chosen ones what is possible", async () => {
  const game = { id: 1, collection: 1, whiteElo: 2100, blackElo: 2200, date: "2026-01-02", event: "Open", eco: "B90", plies: 61, annotated: false, speed: "rapid", round: "" } as const;
  const games: ListedGame[] = [
    { ...game, source: "mine", side: "white", white: "Doe, Jane", black: "Roe, Rick", result: "1-0" },
    { ...game, source: "lichess", side: "black", white: "Poe, Paul", black: "jane", result: "1-0" },
  ];
  vi.spyOn(api, "games").mockResolvedValue({ total: 2, tally: { win: 1, draw: 0, loss: 1 }, games });
  const { container } = render(<GamesPanel id="w" params={{ kind: "games", options: { who: encode(jane) } }} update={update} />);
  const [first, second] = [await screen.findByRole("row", { name: /Roe, Rick/ }), screen.getByRole("row", { name: /Poe, Paul/ })];
  expect(first.textContent).toMatch(/Won.*With White.*Roe, Rick.*2200.*2100/);
  expect(second.textContent).toMatch(/Lost.*With Black.*Poe, Paul.*2100.*2200/);
  expect(screen.queryByRole("combobox", { name: "Folder or database" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Export selection" })).toBeNull();

  fireEvent.click(first, { ctrlKey: true });
  expect([first, second].map((r) => r.getAttribute("aria-selected"))).toEqual(["true", "false"]);
  expect(screen.getByRole("button", { name: "Delete games…" })).toBeTruthy();
  fireEvent.click(second, { ctrlKey: true });
  expect(screen.queryByRole("button", { name: "Delete games…" })).toBeNull();
  expect(screen.getByRole("button", { name: "Copy to my games…" })).toBeTruthy();
  fireEvent.keyDown(container.querySelector("[role=grid]") as Element, { key: "Escape" });
  expect(screen.queryByRole("button", { name: "Export selection" })).toBeNull();
});
