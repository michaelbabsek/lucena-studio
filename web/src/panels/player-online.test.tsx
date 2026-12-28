import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Account, accounts, spelled } from "@/dialogs/import-accounts";
import { type JobState, api } from "@/lib/api";
import { type Who, connect, people } from "@/lib/people";
import { state } from "@/lib/state";
import { PlayerOnline } from "./player-online";
import { lookUp, lookups, removeAccount, startOf, updateAccount } from "./player-online-data";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const DAY = 86_400_000;
const done: JobState = { imported: 2, duplicates: 0, failed: 0, errors: [], done: true, message: null, progress: 1 };
const pgn = '[Event "x"]\n[White "AnnaB"]\n[Black "ben"]\n[UTCDate "2026.07.01"]\n\n1. e4 *\n';
const berg: Who = [{ source: "broadcasts", name: "Berg, Anna" }];

/** A server that keeps folders per database, and the two services. */
let folders: Record<string, { id: number; name: string; parent: null; games: number; sample: boolean }[]>;
let asked: URL[];
let settings: Record<string, unknown>;
let answer: (url: URL) => Response | Promise<Response>;
beforeEach(() => {
  folders = { mine: [], online: [] };
  asked = [];
  settings = {};
  answer = () => new Response(pgn);
  state.set({ jobs: [], dialog: null, notice: null, revision: 0 });
  accounts.set({ list: [], running: {}, outcome: {} });
  people.set({ list: [] });
  lookups.set({ list: [] });
  vi.spyOn(api, "setting").mockResolvedValue(null);
  vi.spyOn(api, "saveSetting").mockImplementation(async (key, value) => ((settings[key] = value), new Response()));
  vi.spyOn(api, "collections").mockImplementation(async (source = "mine") => folders[source] ?? []);
  vi.spyOn(api, "createCollection").mockImplementation(async (name, _, source = "mine") => {
    const id = 1 + Math.max(0, ...(folders[source] ?? []).map((f) => f.id));
    folders[source] = [...(folders[source] ?? []), { id, name, parent: null, games: 2, sample: false }];
    return { id };
  });
  vi.spyOn(api, "deleteCollection").mockImplementation(async (id, source = "mine") => {
    folders[source] = (folders[source] ?? []).filter((f) => f.id !== id);
    return new Response();
  });
  vi.spyOn(api, "startImport").mockResolvedValue({ job: 1 });
  vi.spyOn(api, "job").mockResolvedValue(done);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    asked.push(new URL(String(url)));
    return answer(asked.at(-1) as URL);
  });
});
const list = () => accounts.get().list as Account[];

describe("looking up accounts", () => {
  it("keeps the games apart from the user's own and makes a person of them", async () => {
    await lookUp("annab", ["lichess"], 12);
    expect(folders).toMatchObject({ mine: [], online: [{ name: "Lichess: AnnaB" }] });
    expect(vi.mocked(api.startImport).mock.calls[0]?.[3]).toBe("online");
    expect(Number(asked[0]?.searchParams.get("since"))).toBeGreaterThan(Date.now() - 367 * DAY);
    expect(list()).toMatchObject([{ service: "lichess", name: "AnnaB", source: "online", collection: 1 }]);
    expect(people.get().list).toMatchObject([{ who: [{ source: "online", name: "AnnaB", collection: 1 }] }]);
    // Nobody watched, so a notice says it, and nothing is left of the work.
    expect(state.get().notice?.error).toBe(false);
    expect([lookups.get().list, state.get().jobs]).toEqual([[], []]);
  });

  it("adds accounts to the given person only, never to one with the same name", async () => {
    await connect([{ source: "mine", name: "annab" }], [{ source: "lichess", name: "annab" }]);
    await lookUp("annab", ["lichess"], 12, berg);
    expect(people.get().list.map((p) => p.who.length).sort()).toEqual([2, 2]);
    expect(people.get().list.find((p) => p.who.some((m) => m.source === "online"))?.who[0]).toEqual(berg[0]);
  });

  it("moves an account to the person it is added to, without uniting two people", async () => {
    await lookUp("annab", ["lichess"], 12, [{ source: "broadcasts", name: "Somebody" }]);
    await lookUp("annab", ["lichess"], 12, berg);
    expect(people.get().list.find((p) => p.who[0]?.name === "Berg, Anna")?.who).toHaveLength(2);
    expect(people.get().list.find((p) => p.who[0]?.name === "Somebody")?.who).toHaveLength(1);
  });

  it("asks only for new games, and again from the start for a longer period", async () => {
    await lookUp("annab", ["lichess"], 3);
    await lookUp("annab", ["lichess"], 3);
    const since = (i: number) => Number(asked[i]?.searchParams.get("since"));
    expect(since(1)).toBeGreaterThan(Date.now() - 32 * DAY);
    await lookUp("annab", ["lichess"], 12);
    expect(since(2)).toBeLessThan(Date.now() - 360 * DAY);
    await lookUp("annab", ["lichess"], 0);
    expect(asked[3]?.searchParams.has("since")).toBe(false);
    expect(list()).toHaveLength(1);
    expect(list()[0]).not.toHaveProperty("from");
    await updateAccount(list()[0] as Account);
    expect(since(4)).toBeGreaterThan(Date.now() - 32 * DAY);
  });

  it("keeps what one service has when the other one knows nobody", async () => {
    answer = (url) => (url.host === "api.chess.com" ? new Response("", { status: 404 }) : new Response(pgn));
    await lookUp("annab", ["lichess", "chesscom"], 12);
    expect(lookups.get().list).toMatchObject([{ running: false, clean: false, found: [{ name: "AnnaB" }] }]);
    expect(folders.online).toHaveLength(1);
    expect(state.get().notice?.error).toBe(true);
  });

  it("removes the games and the name, and keeps the person's other names", async () => {
    await lookUp("annab", ["lichess"], 12, berg);
    await removeAccount(list()[0] as Account);
    expect([folders.online, list()]).toEqual([[], []]);
    expect(people.get().list).toMatchObject([{ who: berg }]);
  });

  it("does not trust the number of a folder in a new database", async () => {
    await lookUp("annab", ["lichess"], 12, berg);
    folders.online = [{ id: 1, name: "Lichess: other", parent: null, games: 5, sample: false }];
    await updateAccount(list()[0] as Account);
    expect(list()[0]?.collection).toBe(2);
    expect(people.get().list[0]?.who.map((m) => m.collection)).toEqual([undefined, 2]);
  });
});

it("counts the period back and spells names like the service", () => {
  expect(new Date(startOf(3, new Date(2026, 6, 15)) as number).getMonth()).toBe(3);
  expect(startOf(0)).toBeUndefined();
  expect([spelled(pgn, "annab"), spelled(pgn, "nobody")]).toEqual(["AnnaB", "nobody"]);
});

describe("the form", () => {
  let host: HTMLElement;
  let close = () => {};
  afterEach(() => act(() => close()));
  const show = async (who: Who | undefined, onDone: (who: Who) => void) => {
    host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    close = () => root.unmount();
    await act(async () => root.render(<PlayerOnline who={who} onDone={onDone} />));
  };
  const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement;
  const type = (value: string) =>
    act(async () => {
      const input = host.querySelector("input") as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const submit = () => act(async () => host.querySelector("form")?.requestSubmit());

  it("asks nobody before the button is pressed, then goes on to the player", async () => {
    const onDone = vi.fn();
    await show(undefined, onDone);
    await type("annab");
    expect(asked).toEqual([]);
    await submit();
    await act(() => vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1), 3000));
    expect(onDone).toHaveBeenCalledWith([{ source: "online", name: "AnnaB", collection: 1 }]);
    expect(asked.map((u) => u.host)).toEqual(["lichess.org"]);
    expect(state.get().notice).toBeNull();
  });

  it("explains an unknown name and stays", async () => {
    answer = () => new Response("", { status: 404 });
    const onDone = vi.fn();
    await show(undefined, onDone);
    await type("nobody");
    await submit();
    await act(() => vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain("nobody"), 3000));
    expect(onDone).not.toHaveBeenCalled();
    expect(button("Get games").disabled).toBe(false);
  });

  it("can be cancelled and still offers the games that came", async () => {
    let send!: (text: string) => void;
    answer = () => new Response(new ReadableStream<Uint8Array>({ start: (c) => void (send = (text) => c.enqueue(new TextEncoder().encode(text))) }));
    // The mocked fetch does not know the signal, so the second part arrives and is left out.
    const onDone = vi.fn();
    await show(undefined, onDone);
    await type("annab");
    await submit();
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    const long = `${pgn}\n${"1. e4 e5 ".repeat(12_000)}\n\n`;
    act(() => send(`${long}${pgn}`));
    await act(() => vi.waitFor(() => expect(host.textContent).toContain("Games fetched: 2"), 3000));
    await act(async () => button("Cancel").click());
    act(() => send(`\n${long}${pgn}`));
    await act(() => vi.waitFor(() => expect(button("Show player")).toBeTruthy(), 3000));
    expect(onDone).not.toHaveBeenCalled();
    await act(async () => button("Show player").click());
    expect(onDone).toHaveBeenCalledWith([{ source: "online", name: "AnnaB", collection: 1 }]);
  });

  it("asks before it deletes", async () => {
    await lookUp("annab", ["lichess"], 12, berg);
    await show(berg, () => {});
    await act(async () => button("Remove").click());
    expect(folders.online).toHaveLength(1);
    await act(async () => button("Delete").click());
    await act(() => vi.waitFor(() => expect(host.textContent).not.toContain("AnnaB")));
    expect(folders.online).toEqual([]);
  });
});
