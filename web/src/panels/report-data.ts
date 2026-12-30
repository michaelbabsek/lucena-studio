import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import { type Connection, backend, connect } from "@/lib/backend";
import { type Remote, useRemote } from "@/lib/data";
import { type MoveNode, START_FEN, type Tree, emptyTree, mainlineEnd, nodesAlong, play } from "@/lib/game";
import type { Hint } from "@/lib/state";
import { type Evaluation, improves } from "./report-score";

type Event = ({ type: "evaluation"; ply: number } & Evaluation) | { type: "done" } | { type: "error"; message: string };

export interface Book {
  /** Index of the first move nobody played before, `null` when the whole game is known. */
  ply: number | null;
  games: number;
  alternative: { uci: string; games: number } | null;
  latest: { id: number; white: string; black: string; date: string } | null;
}

async function load<T>(path: string, signal: AbortSignal, body?: unknown): Promise<T> {
  const init = body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  const response = await backend(`/report/${path}`, { ...init, signal });
  const value: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(value && typeof value === "object" && "error" in value ? String(value.error) : response.statusText);
  return value as T;
}

export function useMainline(tree: Tree) {
  return useMemo(() => {
    const moves = nodesAlong(tree, mainlineEnd(tree, []));
    const game = { ...(tree.start !== START_FEN && { start: tree.start }), moves: moves.map((m) => m.uci) };
    return { moves, game, key: JSON.stringify(game) };
  }, [tree]);
}
export type Mainline = ReturnType<typeof useMainline>;

const EMPTY: ReadonlyMap<string, Evaluation> = new Map();

/** Adds results, but none that is less deep than what an engine window has found. */
function merge(old: ReadonlyMap<string, Evaluation>, fresh: (readonly [string, Evaluation])[]) {
  const now = new Map(old);
  for (const [fen, e] of fresh) if (!((now.get(fen)?.depth ?? 0) > (e.depth ?? 0))) now.set(fen, e);
  return now;
}

const WRITE_AFTER = 1000;
const unwritten = new Map<string, object>();
let writing: ReturnType<typeof setTimeout> | undefined;

/** Stores what an engine window has found, so that the next review of the game knows it. Every depth would be a write, so they are collected. */
function keep(engine: string | undefined, fen: string, { cp, mate, best, depth }: Evaluation) {
  unwritten.set(`${engine ?? ""} ${fen}`, { engine, fen, cp, mate, best, depth });
  writing ??= setTimeout(() => {
    writing = undefined;
    const list = [...unwritten.values()];
    unwritten.clear();
    // Without it the review only shows the older result next time.
    for (const body of list) void load("deeper", new AbortController().signal, body).catch(() => undefined);
  }, WRITE_AFTER);
}

/**
 * Evaluations of the whole main line. Stored ones appear at once, `run` calculates the others.
 * `live` is what an engine window says about the position on the board: it replaces a result that is less deep.
 * `time` is what the engine gets for each position, in milliseconds. Results are remembered by position, so that a longer or changed game keeps what is still true.
 */
export function useReport({ moves, game, key }: Mainline, start: string, time: number, engine: string | undefined, live: Hint | undefined) {
  const [known, setKnown] = useState(EMPTY);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const socket = useRef<Connection | null>(null);
  const fens = useMemo(() => [start, ...moves.map((m) => m.fen)], [start, moves]);
  const latest = useRef({ fens, game });
  latest.current = { fens, game };

  const stop = useCallback(() => {
    const ws = socket.current;
    socket.current = null;
    ws?.close();
    setRunning(false);
  }, []);

  useEffect(() => setKnown(EMPTY), [time, engine]);
  useEffect(() => {
    const work = latest.current;
    setError(null);
    if (!work.game.moves.length) return;
    const abort = new AbortController();
    load<(Evaluation | null)[]>("stored", abort.signal, { ...work.game, time, engine }).then(
      (list) => setKnown((old) => merge(old, list.flatMap((e, i) => (e ? [[work.fens[i] as string, e] as const] : [])))),
      // Without stored results the report simply starts empty.
      () => undefined,
    );
    return () => {
      abort.abort();
      stop();
    };
  }, [key, time, engine, stop]);

  useEffect(() => {
    const old = live && known.get(live.fen);
    if (!old || !live.depth) return;
    const fresh: Evaluation = { cp: live.cp, mate: live.mate, best: live.uci, depth: live.depth, live: true };
    if (!improves(fresh, old)) return;
    setKnown((now) => new Map(now).set(live.fen, fresh));
    keep(engine, live.fen, fresh);
  }, [live, known, engine]);

  const run = () => {
    stop();
    setError(null);
    setRunning(true);
    const work = latest.current;
    const ws = connect("/report/session");
    socket.current = ws;
    ws.onopen = () => ws.send(JSON.stringify({ ...work.game, time, engine }));
    ws.onmessage = (message) => {
      if (socket.current !== ws) return;
      const event = JSON.parse(String(message.data)) as Event;
      if (event.type === "evaluation") setKnown((old) => merge(old, [[work.fens[event.ply] as string, event]]));
      else {
        if (event.type === "error") setError(event.message);
        stop();
      }
    };
    ws.onclose = () => {
      if (socket.current !== ws) return;
      setError("connection lost");
      stop();
    };
  };

  const evaluations = useMemo(() => fens.map((f) => known.get(f) ?? null), [fens, known]);
  return { evaluations, fens, running, error, run, stop };
}

export function useBook({ game, key }: Mainline, source: string | undefined): Remote<Book> {
  return useRemote(source && game.moves.length ? `book ${source} ${key}` : null, (signal) => load<Book>("book", signal, { source, ...game }));
}

const lines = new Map<string, string[]>();
const line = async (fen: string, time: number, engine: string | undefined, signal: AbortSignal) => {
  const key = `${engine ?? ""} ${time} ${fen}`;
  const found = lines.get(key) ?? (await load<string[]>(`line?${new URLSearchParams({ fen, time: String(time), ...(engine && { engine }) })}`, signal));
  lines.set(key, found);
  return found;
};

/** How a mistake gets punished, and how the better move would have gone on. */
export function useLines(before: string, move: MoveNode, best: string | null, time: number, engine: string | undefined) {
  const better = best ? play(emptyTree(before), [], best)?.tree.children[0] : undefined;
  return useRemote(`${engine ?? ""} ${time} ${before} ${move.uci} ${best ?? ""}`, async (signal) => {
    const [refutation, rest] = await Promise.all([line(move.fen, time, engine, signal), better ? line(better.fen, time, engine, signal) : []]);
    return { refutation: refutation.slice(0, 6), better: better ? [better.uci, ...rest].slice(0, 8) : [] };
  });
}
