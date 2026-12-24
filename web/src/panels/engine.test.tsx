import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { START_FEN } from "@/lib/game";
import { boards, state } from "@/lib/state";
import EnginePanel from "./engine";

const sockets: FakeSocket[] = [];
class FakeSocket {
  static OPEN = 1;
  readyState = 1;
  sent: { type: string; id: number }[] = [];
  onopen?: () => void;
  onmessage?: (m: { data: string }) => void;
  constructor() {
    sockets.push(this);
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {}
  reply(value: object) {
    act(() => this.onmessage?.({ data: JSON.stringify({ id: this.sent.at(-1)?.id, ...value }) }));
  }
}

const engines = [
  { id: "stockfish", name: "Stockfish", family: "stockfish", kind: "search", rating: null, elo: null },
  { id: "maia3-79m", name: "Maia 3 79M", family: "maia", kind: "policy", rating: null, elo: [600, 2600] },
  { id: "maia-1500", name: "Maia 1500", family: "maia", kind: "policy", rating: 1500, elo: null },
];

beforeEach(() => {
  sockets.length = 0;
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(engines), { headers: { "content-type": "application/json" } })));
});
afterEach(cleanup);

async function open(engine: string) {
  const view = render(<EnginePanel id="w" params={{ kind: "engine", board: 1, engine, running: true }} update={() => {}} />);
  await waitFor(() => expect(sockets).toHaveLength(1));
  act(() => sockets[0]!.onopen?.());
  return view;
}

it("tells the board about the best move and takes it back when the window closes", async () => {
  const view = await open("stockfish");
  sockets[0]!.reply({ type: "started", threads: 1 });
  sockets[0]!.reply({ type: "info", lines: [{ rank: 1, depth: 9, cp: 31, mate: null, nps: 1000, nodes: 5000, pv: ["e2e4", "e7e5"] }] });
  expect(state.get().hints[1]?.w).toEqual({ fen: START_FEN, uci: "e2e4", family: "stockfish", cp: 31, mate: null });
  expect(screen.getByText("+0.31")).toBeTruthy();
  view.unmount();
  expect(state.get().hints[1]?.w).toBeUndefined();
});

it("shows where people and Stockfish part", async () => {
  await open("maia-1500");
  sockets[0]!.reply({ type: "policy", moves: [{ uci: "e2e4", san: "e4", percent: 60 }, { uci: "d2d4", san: "d4", percent: 25 }] });
  act(() => boards.hint(1, "other", { fen: START_FEN, uci: "d2d4", family: "stockfish", cp: 20, mate: null }));
  expect(screen.getByText(/Stockfish prefers/).textContent).toContain("d4");
  expect(screen.getByText(/found by 25/)).toBeTruthy();
  act(() => boards.hint(1, "other", { fen: START_FEN, uci: "e2e4", family: "stockfish", cp: 20, mate: null }));
  expect(screen.queryByText(/Stockfish prefers/)).toBeNull();
});
