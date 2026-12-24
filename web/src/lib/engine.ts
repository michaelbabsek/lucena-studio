import { useEffect, useRef, useState } from "react";

export interface Line {
  rank: number;
  depth: number;
  cp: number | null;
  mate: number | null;
  nps: number | null;
  nodes: number | null;
  pv: string[];
}
export interface Chance {
  uci: string;
  san: string;
  percent: number;
}
type Event =
  | { type: "started"; id: number; threads: number }
  | { type: "info"; id: number; lines: Line[] }
  | { type: "policy"; id: number; moves: Chance[] }
  | { type: "done"; id: number }
  | { type: "error"; message: string };

export interface Analysis {
  /** Position the results belong to. */
  fen: string;
  lines: Line[];
  chances: Chance[];
  threads: number;
  busy: boolean;
}

export interface Request {
  fen: string;
  start?: string;
  moves: string[];
  lines: number;
  threads: number;
  depth?: number;
}

const NOTHING: Analysis = { fen: "", lines: [], chances: [], threads: 0, busy: false };

/** Merges new lines by rank, so that a partial update keeps the other variations visible. */
export function mergeLines(old: Line[], fresh: Line[], max: number): Line[] {
  const byRank = new Map(old.map((l) => [l.rank, l]));
  for (const l of fresh) byRank.set(l.rank, l);
  return [...byRank.values()].filter((l) => l.rank <= max).sort((a, b) => a.rank - b.rank);
}

/** One engine process per window. Stopping closes the connection, which ends the process. */
export function useEngine(engine: string | undefined, running: boolean, request: Request) {
  const [analysis, setAnalysis] = useState(NOTHING);
  const [error, setError] = useState<string | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const sent = useRef(new Map<number, Request>());
  const counter = useRef(0);
  const key = JSON.stringify(request);
  const latest = useRef(request);
  latest.current = request;

  const send = useRef(() => {
    const ws = socket.current;
    if (ws?.readyState !== WebSocket.OPEN) return;
    const id = ++counter.current;
    const { fen: _, ...rest } = latest.current;
    sent.current = new Map([[id, latest.current]]);
    ws.send(JSON.stringify({ type: "analyse", id, ...rest }));
  }).current;

  useEffect(() => {
    if (!engine || !running) return;
    setError(null);
    const { protocol, host } = window.location;
    const ws = new WebSocket(`${protocol === "https:" ? "wss" : "ws"}://${host}/api/engines/${encodeURIComponent(engine)}/session`);
    socket.current = ws;
    ws.onopen = send;
    ws.onmessage = (message) => {
      const event = JSON.parse(String(message.data)) as Event;
      if (event.type === "error") return setError(event.message);
      // Results of an older position are dropped.
      const job = sent.current.get(event.id);
      if (!job) return;
      setAnalysis((old) => {
        const now = old.fen === job.fen ? old : { ...NOTHING, fen: job.fen };
        if (event.type === "started") return { ...now, threads: event.threads, busy: true };
        if (event.type === "info") return { ...now, lines: mergeLines(now.lines, event.lines, job.lines) };
        if (event.type === "policy") return { ...now, chances: event.moves };
        return { ...now, busy: false };
      });
    };
    ws.onclose = () => {
      if (socket.current === ws) {
        socket.current = null;
        setAnalysis((a) => ({ ...a, busy: false }));
      }
    };
    return () => {
      socket.current = null;
      ws.close();
      setAnalysis((a) => ({ ...a, busy: false }));
    };
  }, [engine, running, send]);

  // Scrolling through a game must not start a search for every position.
  useEffect(() => {
    const timer = setTimeout(send, 150);
    return () => clearTimeout(timer);
  }, [key, send]);

  return { analysis, error };
}

export function formatScore(line: Pick<Line, "cp" | "mate">): string {
  if (line.mate !== null) return `${line.mate < 0 ? "−" : ""}#${Math.abs(line.mate)}`;
  const cp = line.cp ?? 0;
  return `${cp > 0 ? "+" : cp < 0 ? "−" : ""}${(Math.abs(cp) / 100).toFixed(2)}`;
}

/** Share of the evaluation bar for White, 0 to 100 (the win probability curve used by Lichess). */
export function whiteShare(cp: number | null, mate: number | null): number {
  if (mate !== null) return mate > 0 ? 100 : 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * (cp ?? 0))) - 1);
}
