import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { encode, people } from "@/lib/people";
import * as windows from "./player-open";
import { PersonMenu } from "./player-menu";
import PlayersPanel from "./players";
import type { PanelParams } from "./types";

const jane = [{ source: "broadcasts", name: "Doe, Jane" }];
const account = { source: "online", name: "janed", collection: 3 };

let answers: (() => void)[] = [];
let slow = false;
beforeEach(() => {
  answers = [];
  slow = false;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  people.set({ list: [], loaded: true });
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://x");
    const q = url.searchParams.get("q");
    const reply = () => {
      if (url.pathname === "/api/people") return q === "doe" ? [{ who: jane[0], games: 40, elo: 2400, last: "2025-01-01" }] : [];
      if (url.pathname === "/api/people/sources") return [{ ...jane[0], games: 40 }, { ...account, games: 7 }];
      if (url.pathname === "/api/collections") return [{ id: 3, name: "Lichess: janed", parent: null, games: 7, sample: false }];
      return url.pathname === "/api/sources" ? [{ id: "broadcasts", name: "Broadcasts", games: 9 }, { id: "online", name: "Online", games: 7 }] : null;
    };
    if (slow && q) await new Promise<void>((resolve) => answers.push(resolve));
    return new Response(JSON.stringify(reply()), { headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

let params: PanelParams;
function Window({ start }: { start: PanelParams }) {
  const [now, setNow] = useState(start);
  params = now;
  return <PlayersPanel id="w" params={now} update={(change) => setNow((p) => ({ ...p, ...change }))} />;
}
const open = (options?: PanelParams["options"], source?: string) => render(<Window start={{ kind: "players", options, source }} />);

it("takes the first hit, also when Enter comes before the answer", async () => {
  const show = vi.spyOn(windows, "openPlayer").mockReturnValue();
  slow = true;
  open();
  const field = screen.getByRole("combobox");
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: "doe" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(show).not.toHaveBeenCalled();
  await waitFor(() => expect(answers).toHaveLength(1));
  await act(async () => answers[0]!());
  expect(show.mock.calls[0]?.[0]).toEqual(jane);
  // The search stays where it is.
  expect(params.options).toBeUndefined();
});

it("fetches nothing from the internet unasked", async () => {
  const show = vi.spyOn(windows, "openPlayer").mockReturnValue();
  open();
  const field = screen.getByRole("combobox");
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: "nobody" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await screen.findByText(/Nobody called “nobody”/);
  expect(screen.getByRole("option").textContent).toContain("Lichess");
  expect(show).not.toHaveBeenCalled();
});

it("lists pinned players before the recent ones", () => {
  const show = vi.spyOn(windows, "openPlayer").mockReturnValue();
  people.set({ list: [{ who: [{ source: "broadcasts", name: "Roe, Max" }], pinned: false, seen: 9 }, { who: jane, pinned: true, seen: 1 }] });
  open();
  expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([expect.stringContaining("Doe, Jane"), expect.stringContaining("Roe, Max")]);
  fireEvent.click(screen.getByRole("button", { name: /^Doe, Jane/ }));
  expect(show).toHaveBeenCalledWith(jane);
});

it("turns a window of an older version into the moves of the player", async () => {
  open({ player: "Doe, Jane", tab: "statistics", speeds: "blitz", months: 12, rival: "" }, "broadcasts");
  await waitFor(() => expect(params.options).toEqual({ who: encode(jane), filter: '{"speeds":["blitz"]}' }));
  // Without a board there is nothing to follow.
  expect(screen.getByRole("button", { name: "Show board" })).toBeTruthy();
});

it("unfolds the names of a player, separates them, and closes with Escape", async () => {
  people.set({ list: [{ who: [...jane, account], pinned: false, seen: 1 }] });
  const onWho = vi.fn();
  render(<PersonMenu who={[...jane, account]} onWho={onWho} />);
  const button = screen.getByRole("button", { name: "Doe, Jane" });
  fireEvent.click(button);
  const names = await screen.findByRole("list", { name: "Databases" });
  await waitFor(() => expect(names.textContent).toBe("Doe, Jane Broadcasts40janed Lichess7"));
  fireEvent.click(screen.getByRole("button", { name: "Separate janed" }));
  expect(onWho).toHaveBeenCalledWith(jane);
  await waitFor(() => expect(people.get().list[0]?.who).toEqual(jane));
  fireEvent.keyDown(screen.getByRole("button", { name: "Pin" }), { key: "Escape" });
  expect(screen.queryByRole("button", { name: "Pin" })).toBeNull();
  expect(document.activeElement).toBe(button);
});
