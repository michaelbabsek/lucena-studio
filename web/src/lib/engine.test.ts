import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { formatScore, mergeLines, useEngine, whiteShare } from "./engine";

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 1;
  sent: { id: number; moves: string[] }[] = [];
  onopen?: () => void;
  onmessage?: (m: { data: string }) => void;
  onclose?: () => void;
  closed = false;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.closed = true;
  }
  reply(value: unknown) {
    act(() => this.onmessage?.({ data: JSON.stringify(value) }));
  }
}

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.useFakeTimers();
});

const line = (rank: number, cp: number) => ({ rank, depth: 1, cp, mate: null, nps: null, nodes: null, pv: ["e2e4"] });
const request = (fen: string) => ({ fen, moves: [fen], lines: 2, threads: 1 });

it("ignores results of an earlier position and stops the process", () => {
  const { result, rerender } = renderHook(({ fen, on }) => useEngine("program", on, request(fen)), { initialProps: { fen: "a", on: true } });
  const ws = FakeSocket.all[0]!;
  act(() => ws.onopen?.());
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
  expect(FakeSocket.all).toHaveLength(1);
});

it("shows the earlier result of a known position until the new search is deeper", () => {
  const { result, rerender } = renderHook(({ fen }) => useEngine("program", true, request(fen)), { initialProps: { fen: "a" } });
  const ws = FakeSocket.all[0]!;
  act(() => ws.onopen?.());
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
  const ws = FakeSocket.all[0]!;
  act(() => ws.onopen?.());
  ws.reply({ type: "started", id: 1, threads: 1 });
  expect(result.current).toMatchObject({ ready: true, busy: true });
  rerender({ on: false });
  act(() => vi.advanceTimersByTime(1000));
  expect(ws.sent.at(-1)).toEqual({ type: "stop" });
  expect(ws.closed).toBe(false);
  ws.reply({ type: "error", message: "engine stopped unexpectedly" });
  act(() => ws.onclose?.());
  expect(result.current).toMatchObject({ error: "engine stopped unexpectedly", busy: false });
  act(() => result.current.restart());
  expect(FakeSocket.all).toHaveLength(2);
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
