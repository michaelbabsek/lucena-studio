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
  /** Position and engine the results belong to. */
  fen: string;
  engine: string;
  /** Strength asked for, if the engine has a choice. */
  elo?: number;
  lines: Line[];
  chances: Chance[];
  /** Best line of every depth so far. */
  trace: Line[];
  /** Threads the server granted; other windows may have taken the rest. */
  threads: number;
}

export interface Request {
  fen: string;
  start?: string;
  moves: string[];
  lines: number;
  threads: number;
  depth?: number;
  elo?: number;
}

const NOTHING: Analysis = { fen: "", engine: "", lines: [], chances: [], trace: [], threads: 0 };
const REMEMBERED = 200;
const nameOf = (engine: string, { fen, elo }: Request) => `${engine} ${elo ?? ""} ${fen}`;

/**
 * Merges new lines by rank, so that a partial update keeps the other variations visible. A search that starts over
 * begins at depth 1; the deeper line stays until the new one has caught up. No move is listed twice.
 */
export function mergeLines(old: Line[], fresh: Line[], max: number): Line[] {
  const byRank = new Map(old.map((l) => [l.rank, l]));
  for (const l of fresh) if ((byRank.get(l.rank)?.depth ?? 0) <= l.depth) byRank.set(l.rank, l);
  const moves = new Set<string | undefined>();
  return [...byRank.values()]
    .filter((l) => l.rank <= max)
    .sort((a, b) => a.rank - b.rank)
    .filter((l) => !moves.has(l.pv[0]) && moves.add(l.pv[0]));
}

function extendTrace(trace: Line[], best: Line | undefined): Line[] {
  if (!best) return trace;
  return trace.at(-1) === best ? trace : [...trace.filter((l) => l.depth < best.depth), best];
}

/**
 * One engine process per window. Stopping closes the connection, which ends the process; without a request the
 * process waits. Positions seen before show their earlier result at once.
 */
export function useEngine(engine: string | undefined, running: boolean, request: Request | null) {
  const [analysis, setAnalysis] = useState(NOTHING);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);
  const socket = useRef<WebSocket | null>(null);
  const sent = useRef<{ id: number; request: Request } | null>(null);
  const known = useRef(new Map<string, Analysis>());
  const counter = useRef(0);
  const changed = useRef(Number.NEGATIVE_INFINITY);
  const key = JSON.stringify(request);
  const latest = useRef(request);
  latest.current = request;

  const send = useRef(() => {
    const ws = socket.current;
    if (ws?.readyState !== WebSocket.OPEN) return;
    const now = latest.current;
    if (!now) {
      if (sent.current) ws.send(JSON.stringify({ type: "stop" }));
      sent.current = null;
      return setBusy(false);
    }
    const id = ++counter.current;
    const { fen: _, ...rest } = now;
    sent.current = { id, request: now };
    ws.send(JSON.stringify({ type: "analyse", id, ...rest }));
  }).current;

  useEffect(() => {
    if (!engine || !running) return;
    setError(null);
    setReady(false);
    const { protocol, host } = window.location;
    const ws = new WebSocket(`${protocol === "https:" ? "wss" : "ws"}://${host}/api/engines/${encodeURIComponent(engine)}/session`);
    socket.current = ws;
    ws.onopen = send;
    ws.onmessage = (message) => {
      if (socket.current !== ws) return;
      const event = JSON.parse(String(message.data)) as Event;
      if (event.type === "error") return setError(event.message);
      // Results of an older position are dropped.
      const job = sent.current;
      if (!job || job.id !== event.id) return;
      if (event.type === "done") return setBusy(false);
      const { fen, lines, elo } = job.request;
      const name = nameOf(engine, job.request);
      const now = known.current.get(name) ?? { ...NOTHING, fen, engine, elo };
      const next = { ...now };
      if (event.type === "started") {
        setReady(true);
        setBusy(true);
        setError(null);
        next.threads = event.threads;
      } else if (event.type === "info") {
        next.lines = mergeLines(now.lines, event.lines, lines);
        next.trace = extendTrace(now.trace, next.lines[0]);
      } else next.chances = event.moves;
      known.current.delete(name);
      known.current.set(name, next);
      if (known.current.size > REMEMBERED) known.current.delete(known.current.keys().next().value ?? "");
      setAnalysis(next);
    };
    ws.onclose = () => {
      if (socket.current !== ws) return;
      socket.current = null;
      setError((e) => e ?? "connection closed");
      setBusy(false);
    };
    return () => {
      socket.current = null;
      sent.current = null;
      ws.close();
      setBusy(false);
    };
  }, [engine, running, round, send]);

  // A single step is analysed at once. Scrolling through a game must not start a search for every position.
  useEffect(() => {
    const now = Date.now();
    const pause = now - changed.current < 300 ? 150 : 0;
    changed.current = now;
    const timer = setTimeout(send, pause);
    return () => clearTimeout(timer);
  }, [key, send]);

  return {
    /** Results of another position until the first ones of this position arrive. */
    analysis: (engine && request && known.current.get(nameOf(engine, request))) || analysis,
    busy,
    error,
    /** False while the process is still loading. */
    ready,
    restart: () => setRound((n) => n + 1),
  };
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
