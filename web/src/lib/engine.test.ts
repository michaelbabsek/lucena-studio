import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { formatScore, mergeLines, useEngine, whiteShare } from "./engine";
import { type Analyse, type Answer, type Listener, type Question, open } from "@/engines/session";

vi.mock("@/engines/session", async (original) => ({ ...(await original<object>()), open: vi.fn() }));

class FakeEngine {
  static all: FakeEngine[] = [];
  sent: Analyse[] = [];
  closed = false;
  constructor(readonly listener: Listener) {
    FakeEngine.all.push(this);
  }
  ask(question: Question) {
    this.sent.push(question as Analyse);
  }
  close() {
    this.closed = true;
  }
  reply(value: unknown) {
    act(() => this.listener.onAnswer(value as Answer));
  }
}

beforeEach(() => {
  FakeEngine.all = [];
  vi.mocked(open).mockImplementation((_, listener) => new FakeEngine(listener));
  vi.useFakeTimers();
});

const line = (rank: number, cp: number) => ({ rank, depth: 1, cp, mate: null, nps: null, nodes: null, pv: ["e2e4"] });
const request = (fen: string) => ({ fen, moves: [fen], lines: 2, threads: 1 });

it("ignores results of an earlier position and stops the process", () => {
  const { result, rerender } = renderHook(({ fen, on }) => useEngine("program", on, request(fen)), { initialProps: { fen: "a", on: true } });
  const ws = FakeEngine.all[0]!;
  act(() => ws.listener.onOpen());
  ws.reply({ type: "info", id: 1, lines: [line(1, 10)] });
  expect(result.current.analysis).toMatchObject({ fen: "a", lines: [{ cp: 10 }] });
  // Three quick changes lead to a single new search.
  act(() => vi.advanceTimersByTime(1000));
  ws.sent = [];
  for (const fen of ["b", "c", "d"]) rerender({ fen, on: true });
  act(() => vi.advanceTimersByTime(200));
  expect(ws.sent.map((s) => s.moves)).toEqual([["d"]]);
  const { id } = ws.sent[0]!;
  ws.reply({ type: "info", id: 1, lines: [line(1, 99)] });
  expect(result.current.analysis.lines[0]?.cp).toBe(10);
  ws.reply({ type: "info", id, lines: [line(1, 5)] });
  expect(result.current.analysis).toMatchObject({ fen: "d", lines: [{ cp: 5 }] });
  rerender({ fen: "d", on: false });
  expect(ws.closed).toBe(true);
  expect(FakeEngine.all).toHaveLength(1);
});

it("shows the earlier result of a known position until the new search is deeper", () => {
  const { result, rerender } = renderHook(({ fen }) => useEngine("program", true, request(fen)), { initialProps: { fen: "a" } });
  const ws = FakeEngine.all[0]!;
  act(() => ws.listener.onOpen());
  const visit = (fen: string) => {
    rerender({ fen });
    act(() => vi.advanceTimersByTime(1000));
    return ws.sent.at(-1)!.id;
  };
  ws.reply({ type: "info", id: visit("a"), lines: [{ ...line(1, 30), depth: 20 }] });
  visit("b");
  const id = visit("a");
  expect(result.current.analysis).toMatchObject({ fen: "a", lines: [{ depth: 20 }] });
  ws.reply({ type: "info", id, lines: [{ ...line(1, 80), depth: 4 }] });
  expect(result.current.analysis.lines[0]).toMatchObject({ depth: 20, cp: 30 });
  ws.reply({ type: "info", id, lines: [{ ...line(1, 35), depth: 21 }] });
  expect(result.current.analysis.trace.map((l) => [l.depth, l.cp])).toEqual([[20, 30], [21, 35]]);
});

it("pauses without a request and starts again after a crash", () => {
  const { result, rerender } = renderHook(({ on }) => useEngine("program", true, on ? request("a") : null), { initialProps: { on: true } });
  const ws = FakeEngine.all[0]!;
  act(() => ws.listener.onOpen());
  ws.reply({ type: "started", id: 1, threads: 1 });
  expect(result.current).toMatchObject({ ready: true, busy: true });
  rerender({ on: false });
  act(() => vi.advanceTimersByTime(1000));
  expect(ws.sent.at(-1)).toEqual({ type: "stop" });
  expect(ws.closed).toBe(false);
  ws.reply({ type: "error", message: "engine stopped unexpectedly" });
  expect(result.current).toMatchObject({ error: "engine stopped unexpectedly", busy: false });
  act(() => result.current.restart());
  expect(FakeEngine.all).toHaveLength(2);
  expect(result.current.error).toBeNull();
});

it("merges and formats", () => {
  expect(mergeLines([line(1, 1), line(3, 3)], [{ ...line(2, 2), pv: ["d2d4"] }], 2).map((l) => l.rank)).toEqual([1, 2]);
  expect(mergeLines([line(1, 1)], [line(2, 2)], 2)).toHaveLength(1);
  expect([{ cp: 22, mate: null }, { cp: -5, mate: null }, { cp: 0, mate: null }, { cp: null, mate: -3 }].map(formatScore)).toEqual(["+0.22", "−0.05", "0.00", "−#3"]);
  expect(whiteShare(0, null)).toBe(50);
  expect(whiteShare(null, -1)).toBe(0);
  expect(whiteShare(300, null)).toBeGreaterThan(70);
});
