import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Filter, api } from "@/lib/api";
import { view as docking } from "@/workspace/dock";
import { FilterBar, type FilterBarProps } from "./filter-bar";

configure({ asyncUtilTimeout: 4000 });

let filter: Filter;
let board: number | undefined;
function Host({ start = {}, ...props }: Partial<FilterBarProps> & { start?: Filter }) {
  const [now, setNow] = useState(start);
  filter = now;
  return <FilterBar of={{ source: "broadcasts" }} filter={now} onChange={setNow} {...props} />;
}
const input = () => screen.getByRole<HTMLInputElement>("combobox");
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const press = (key: string, on: HTMLElement = input()) => fireEvent.keyDown(on, { key });
const options = () => screen.queryAllByRole("option").map((o) => o.textContent);

beforeEach(() => {
  filter = {};
  board = undefined;
  docking.set({ shown: [], meant: [] });
  vi.spyOn(api, "gameFields").mockResolvedValue([{ value: "Round", games: 9 }, { value: "UTCTime", games: 9 }]);
  vi.spyOn(api, "gameValues").mockImplementation(async ({ field, q }) => (field === "event" && "Tata Steel 2025".toLowerCase().includes(q ?? "") ? [{ value: "Tata Steel 2025", games: 70 }] : field === "Round" ? [{ value: "4", games: 8 }, { value: "14", games: 3 }] : []));
});
afterEach(cleanup);

it("applies typed text with Enter, also before the server has answered", async () => {
  render(<Host />);
  act(() => input().focus());
  type("B90");
  press("Enter");
  expect(filter).toEqual({ eco: "B90" });
  expect([input().value, options().length, document.activeElement === input()]).toEqual(["", 0, true]);
  type("tata");
  press("Enter");
  await waitFor(() => expect(filter).toEqual({ eco: "B90", event: "tata" }));
  // Once for each kind of value, not for every letter.
  expect(api.gameValues).toHaveBeenCalledTimes(2);
});

it("lists the fields, and the values of the chosen one", async () => {
  render(<Host />);
  act(() => input().focus());
  expect(options().slice(0, 3)).toEqual(["Player", "Result", "Elo"]);
  fireEvent.click(await screen.findByRole("option", { name: "Round" }));
  expect(screen.queryByRole("option", { name: "UTCTime" })).toBeNull();
  await waitFor(() => expect(options()).toEqual(["48", "143"]));
  press("ArrowDown");
  press("Enter");
  expect(filter).toEqual({ tags: { Round: '"14"' } });
  expect(screen.getByRole("button", { name: "Round: 14" }).textContent).toBe("Round 14");
});

it("edits a chip, empties and removes it", async () => {
  render(<Host start={{ event: '"Norway Chess"', minElo: 2700 }} />);
  fireEvent.click(screen.getByRole("button", { name: "Tournament: Norway Chess" }));
  expect(input().value).toBe("Norway Chess");
  // Enter without a change keeps it.
  press("Enter");
  expect(filter.event).toBe('"Norway Chess"');
  fireEvent.click(screen.getByRole("button", { name: "Tournament: Norway Chess" }));
  type("tata");
  fireEvent.click(await screen.findByRole("option", { name: /Tata Steel 2025/ }));
  expect(filter.event).toBe('"Tata Steel 2025"');

  fireEvent.click(screen.getByRole("button", { name: /^Elo/ }));
  const to = screen.getByRole("textbox", { name: "Elo to" });
  fireEvent.change(to, { target: { value: "2800" } });
  press("Enter", to);
  expect(filter).toMatchObject({ minElo: 2700, maxElo: 2800 });

  fireEvent.click(screen.getByRole("button", { name: /Remove filter: Tournament/ }));
  expect(filter).toEqual({ minElo: 2700, maxElo: 2800 });
  press("Backspace");
  expect(filter).toEqual({});
});

it("takes several speeds, clears everything and leaves with Escape", () => {
  const outside = vi.fn();
  render(<div onKeyDown={outside}><Host start={{ collection: 4, eco: "B90" }} /></div>);
  type("time control");
  press("Enter");
  fireEvent.click(screen.getByRole("option", { name: "Blitz" }));
  fireEvent.click(screen.getByRole("option", { name: "Rapid" }));
  expect(filter.speeds).toEqual(["rapid", "blitz"]);
  press("Escape");
  expect([options().length, outside.mock.calls.length]).toEqual([0, 0]);
  fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
  expect(filter).toEqual({ collection: 4 });
});

it("means the opponent when games are seen from a side", async () => {
  render(<Host view="player" of={{ who: [{ source: "broadcasts", name: "Lind, Eva" }] }} />);
  fireEvent.focus(input());
  expect(options().slice(0, 2)).toEqual(["Opponent", "Colour"]);
  type("berg");
  press("Enter");
  await waitFor(() => expect(filter).toEqual({ opponent: "berg" }));
});

it("offers the position of a board, and asks which one only if there are several", () => {
  const props = { onPosition: (b: number | undefined) => (board = b) };
  docking.set({ shown: [1], meant: [1] });
  const { rerender } = render(<Host {...props} />);
  type("position");
  press("Enter");
  expect(board).toBe(1);
  docking.set({ shown: [1, 4], meant: [1, 4] });
  rerender(<Host {...props} position={1} />);
  fireEvent.click(screen.getByRole("button", { name: "Position on the board: Board 1" }));
  fireEvent.click(screen.getByRole("option", { name: "Board 2" }));
  expect(board).toBe(4);
});

it("saves under a name", () => {
  const onSave = vi.fn();
  render(<Host start={{ eco: "B90" }} onSave={onSave} />);
  fireEvent.click(screen.getByRole("button", { name: "Save filter" }));
  const name = within(screen.getByRole("group")).getByRole("textbox", { name: "Name of the filter" });
  fireEvent.change(name, { target: { value: " Najdorf " } });
  press("Enter", name);
  expect(onSave).toHaveBeenCalledWith("Najdorf");
  expect(input()).toBeTruthy();
});
