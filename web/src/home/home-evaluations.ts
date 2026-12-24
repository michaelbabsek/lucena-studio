// Evaluates a whole game with one Stockfish process, position after position, while it is being replayed.
import { useEffect, useMemo } from "react";
import type { Line } from "@/lib/engine";
import type { MoveNode } from "@/lib/game";
import { createStore } from "@/lib/store";

export type Score = Pick<Line, "cp" | "mate" | "pv">;
const DEPTH = 14;

/** By position, kept until the page is reloaded, so that no game is calculated twice. */
const known = createStore<{ scores: Record<string, Score> }>({ scores: {} });

type Event = { type: "info"; id: number; lines: Line[] } | { type: "done"; id: number } | { type: "error"; message: string } | { type: "started" | "policy" };

export function useEvaluations(engine: string | undefined, start: string, moves: readonly MoveNode[]): (Score | undefined)[] {
  useEffect(() => {
    if (engine && moves.length) return evaluate(engine, start, moves);
  }, [engine, start, moves]);
  const scores = known.use((s) => s.scores);
  return useMemo(() => [scores[start], ...moves.map((m, i) => (m.san.endsWith("#") ? mated(i, start) : scores[m.fen]))], [scores, start, moves]);
}

/** Checkmate needs no engine. Mate in 0 for the side that has just moved. */
function mated(index: number, start: string): Score {
  const whiteMoved = (index % 2 === 0) === (start.split(" ")[1] === "w");
  return { cp: null, mate: whiteMoved ? 1 : -1, pv: [] };
}

function evaluate(engine: string, start: string, moves: readonly MoveNode[]): () => void {
  const fens = [start, ...moves.map((m) => m.fen)];
  const todo = fens.flatMap((fen, i) => (known.get().scores[fen] || moves[i - 1]?.san.endsWith("#") ? [] : [i]));
  if (!todo.length) return () => undefined;
  const { protocol, host } = window.location;
  const socket = new WebSocket(`${protocol === "https:" ? "wss" : "ws"}://${host}/api/engines/${encodeURIComponent(engine)}/session`);
  let latest: Line | undefined;
  const next = () => {
    const id = todo[0];
    if (id === undefined) return socket.close();
    latest = undefined;
    socket.send(JSON.stringify({ type: "analyse", id, start, moves: moves.slice(0, id).map((m) => m.uci), lines: 1, threads: 2, depth: DEPTH }));
  };
  socket.onopen = next;
  socket.onmessage = (message) => {
    const event = JSON.parse(String(message.data)) as Event;
    if (event.type === "error") return socket.close();
    if (event.type === "info" && event.id === todo[0]) latest = event.lines[0] ?? latest;
    if (event.type !== "done") return;
    const fen = fens[todo.shift() ?? -1];
    if (fen && latest) {
      const { cp, mate, pv } = latest;
      known.set((s) => ({ scores: { ...s.scores, [fen]: { cp, mate, pv } } }));
    }
    next();
  };
  return () => socket.close();
}
