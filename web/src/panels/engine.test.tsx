import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { START_FEN } from "@/lib/game";
import { boards, state } from "@/lib/state";
import EnginePanel from "./engine";
import { type Analyse, type Answer, type Listener, type Question, open as openEngine } from "@/engines/session";

vi.mock("@/engines/session", async (original) => ({ ...(await original<object>()), open: vi.fn() }));

const started: FakeEngine[] = [];
class FakeEngine {
  sent: Analyse[] = [];
  constructor(readonly listener: Listener) {
    started.push(this);
  }
  ask(question: Question) {
    this.sent.push(question as Analyse);
  }
  close() {}
  reply(value: object) {
    act(() => this.listener.onAnswer({ id: this.sent.at(-1)?.id, ...value } as Answer));
  }
}

const engines = [
  { id: "stockfish", name: "Stockfish", family: "stockfish", kind: "search", elo: null },
  { id: "maia3-79m", name: "Maia 3 79M", family: "maia", kind: "policy", elo: [600, 2600] },
  { id: "maia3-5m", name: "Maia 3 5M", family: "maia", kind: "policy", elo: [600, 2600] },
];

beforeEach(() => {
  started.length = 0;
  vi.mocked(openEngine).mockImplementation((_, listener) => new FakeEngine(listener));
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(engines), { headers: { "content-type": "application/json" } })));
});
afterEach(cleanup);

async function open(engine: string, update = () => {}, more = {}) {
  const view = render(<EnginePanel id="w" params={{ kind: "engine", board: 1, engine, running: true, ...more }} update={update} />);
  await waitFor(() => expect(started).toHaveLength(1));
  act(() => started[0]!.listener.onOpen());
  return view;
}

it("tells the board about the best move and takes it back when the window closes", async () => {
  const view = await open("stockfish");
  started[0]!.reply({ type: "started", threads: 1 });
  started[0]!.reply({ type: "info", lines: [{ rank: 1, depth: 9, cp: 31, mate: null, nps: 1000, nodes: 5000, pv: ["e2e4", "e7e5"] }] });
  expect(state.get().hints[1]?.w).toEqual({ fen: START_FEN, uci: "e2e4", family: "stockfish", cp: 31, mate: null, depth: 9 });
  expect(screen.getByText("+0.31")).toBeTruthy();
  view.unmount();
  expect(state.get().hints[1]?.w).toBeUndefined();
});

it("shows where people and Stockfish part", async () => {
  await open("maia3-5m");
  started[0]!.reply({ type: "policy", moves: [{ uci: "e2e4", san: "e4", percent: 60 }, { uci: "d2d4", san: "d4", percent: 25 }] });
  act(() => boards.hint(1, "other", { fen: START_FEN, uci: "d2d4", family: "stockfish", cp: 20, mate: null }));
  expect(screen.getByText(/Stockfish prefers/).textContent).toContain("d4");
  expect(screen.getByText(/found by 25/)).toBeTruthy();
  act(() => boards.hint(1, "other", { fen: START_FEN, uci: "e2e4", family: "stockfish", cp: 20, mate: null }));
  expect(screen.queryByText(/Stockfish prefers/)).toBeNull();
});

it("offers every engine in every window", async () => {
  const update = vi.fn();
  for (const [engine, value] of [["stockfish", "stockfish"], ["maia3-79m", "maia3-79m"], ["maia3-5m", "maia3-5m"]] as const) {
    started.length = 0;
    await open(engine, update);
    const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Engine" });
    expect([...select.options].map((o) => o.value)).toEqual(["stockfish", "maia3-79m", "maia3-5m"]);
    expect(select.value).toBe(value);
    cleanup();
  }
});

it("goes from Maia to Stockfish with a limit, but keeps the settings the window has", async () => {
  const update = vi.fn();
  const choose = (value: string) => fireEvent.change(screen.getByRole("combobox", { name: "Engine" }), { target: { value } });
  await open("maia3-79m", update, { elo: 1850 });
  choose("stockfish");
  expect(update).toHaveBeenLastCalledWith({ engine: "stockfish", depth: 24, threads: 2 });
  cleanup();
  started.length = 0;
  // Without a depth, the user has chosen "unlimited".
  await open("maia3-79m", update, { threads: 4 });
  choose("stockfish");
  expect(update).toHaveBeenLastCalledWith({ engine: "stockfish" });
  cleanup();
  started.length = 0;
  await open("stockfish", update, { elo: 1850 });
  choose("maia3-79m");
  expect(update).toHaveBeenLastCalledWith({ engine: "maia3-79m", elo: 1850 });
});
