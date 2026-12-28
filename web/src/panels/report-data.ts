import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import { type Remote, useRemote } from "@/lib/data";
import { type MoveNode, START_FEN, type Tree, emptyTree, mainlineEnd, nodesAlong, play } from "@/lib/game";
import type { Evaluation } from "./report-score";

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
  const response = await fetch(`/api/report/${path}`, { ...init, signal });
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

/**
 * Evaluations of the whole main line. Stored ones appear at once, `run` calculates the others.
 * `time` is what the engine gets for each position, in milliseconds. Results are remembered by position, so that a longer or changed game keeps what is still true.
 */
export function useReport({ moves, game, key }: Mainline, start: string, time: number, engine: string | undefined) {
  const [known, setKnown] = useState(EMPTY);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const socket = useRef<WebSocket | null>(null);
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
      (list) => setKnown((old) => new Map([...old, ...list.flatMap((e, i) => (e ? [[work.fens[i] as string, e] as const] : []))])),
      // Without stored results the report simply starts empty.
      () => undefined,
    );
    return () => {
      abort.abort();
      stop();
    };
  }, [key, time, engine, stop]);

  const run = () => {
    stop();
    setError(null);
    setRunning(true);
    const work = latest.current;
    const { protocol, host } = window.location;
    const ws = new WebSocket(`${protocol === "https:" ? "wss" : "ws"}://${host}/api/report/session`);
    socket.current = ws;
    ws.onopen = () => ws.send(JSON.stringify({ ...work.game, time, engine }));
    ws.onmessage = (message) => {
      if (socket.current !== ws) return;
      const event = JSON.parse(String(message.data)) as Event;
      if (event.type === "evaluation") setKnown((old) => new Map(old).set(work.fens[event.ply] as string, event));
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
  return useRemote(`${engine ?? ""} ${time} ${before} ${move.uci}`, async (signal) => {
    const [refutation, rest] = await Promise.all([line(move.fen, time, engine, signal), better ? line(better.fen, time, engine, signal) : []]);
    return { refutation: refutation.slice(0, 6), better: better ? [better.uci, ...rest].slice(0, 8) : [] };
  });
}
