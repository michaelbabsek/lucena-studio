// How a window talks to an engine. Most run in the browser of the visitor, in a worker of their own; the others still run
// as a program behind the server. Both speak these messages.
import type { Chance, Line } from "@/lib/engine";

export interface Clock {
  white: number;
  black: number;
  increment: number;
}
export interface Analyse {
  type: "analyse";
  /** Comes back with every answer. A new question ends the one before. */
  id: number;
  /** FEN of the first position, or nothing for the normal starting position. */
  start?: string;
  /** Moves from there in UCI notation. Castling is the king's own move, as in e1g1. */
  moves: string[];
  lines: number;
  threads: number;
  /** Without it the engine goes on until it is stopped. */
  depth?: number;
  /** Milliseconds of both sides: the engine decides itself how long it thinks, and `depth` means nothing. Not for Maia. */
  clock?: Clock;
  /** Strength, for networks where it can be chosen. */
  elo?: number;
}
export type Question = Analyse | { type: "stop" };

export type Answer =
  /** The engine has loaded and begins. `device` says what calculates, such as "Apple M4", if that is a graphics processor. */
  | { type: "started"; id: number; threads: number; device?: string }
  /** How much of a large download is there, from 0 to 1. Only before the first `started`. */
  | { type: "loading"; share: number }
  /** Scores (`cp`, `mate`) are from White's point of view. */
  | { type: "info"; id: number; lines: Line[] }
  /** Most likely move first. */
  | { type: "policy"; id: number; moves: Chance[] }
  | { type: "done"; id: number }
  | { type: "error"; message: string };

export interface Session {
  ask: (question: Question) => void;
  close: () => void;
}
export interface Listener {
  onOpen: () => void;
  onAnswer: (answer: Answer) => void;
  onClose: () => void;
}

/** An engine in a worker. The worker gets one `Start`, then `Question`s, and posts `Answer`s. */
export interface Start {
  type: "start";
  engine: string;
  /** Where the network of the engine is, if it has one. */
  network: string;
}
interface Local {
  worker: () => Worker;
  /** Whether this browser can run it. Otherwise the server does. */
  supported: () => Promise<boolean>;
}

/** Whether the browser lets pages calculate on a real graphics processor. One that is only imitated is slower than none. */
export async function hasGpu(): Promise<boolean> {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" }).catch(() => null);
  return !!adapter && !adapter.info.isFallbackAdapter && adapter.info.architecture !== "swiftshader";
}

const threads = async () => globalThis.crossOriginIsolated === true && typeof SharedArrayBuffer !== "undefined";
const LOCAL: [test: RegExp, engine: Local][] = [
  [/^stockfish$/, { worker: () => new Worker(new URL("./stockfish/worker.ts", import.meta.url), { type: "module" }), supported: threads }],
  [/^maia3-/, { worker: () => new Worker(new URL("./maia3/worker.ts", import.meta.url), { type: "module" }), supported: hasGpu }],
  [/^lc0$/, { worker: () => new Worker(new URL("./leela/worker.ts", import.meta.url), { type: "module" }), supported: hasGpu }],
];

export function open(engine: string, listener: Listener): Session {
  const local = LOCAL.find(([test]) => test.test(engine))?.[1];
  if (!local) return onServer(engine, listener);
  let session: Session | null = null;
  let closed = false;
  void local.supported().then((yes) => {
    if (closed) return;
    session = yes ? inWorker(engine, local, listener) : onServer(engine, listener);
  });
  return {
    ask: (question) => session?.ask(question),
    close: () => {
      closed = true;
      session?.close();
    },
  };
}

function inWorker(engine: string, { worker }: Local, { onOpen, onAnswer }: Listener): Session {
  const running = worker();
  running.onmessage = (e: MessageEvent<Answer>) => onAnswer(e.data);
  running.onerror = (e) => {
    e.preventDefault();
    onAnswer({ type: "error", message: e.message || "the engine could not be loaded" });
  };
  const start: Start = { type: "start", engine, network: `/api/networks/${encodeURIComponent(engine)}` };
  running.postMessage(start);
  // `ask` works only once the caller has the session.
  queueMicrotask(onOpen);
  return { ask: (question) => running.postMessage(question), close: () => running.terminate() };
}

function onServer(engine: string, { onOpen, onAnswer, onClose }: Listener): Session {
  const { protocol, host } = window.location;
  const ws = new WebSocket(`${protocol === "https:" ? "wss" : "ws"}://${host}/api/engines/${encodeURIComponent(engine)}/session`);
  ws.onopen = onOpen;
  ws.onmessage = (message) => onAnswer(JSON.parse(String(message.data)) as Answer);
  ws.onclose = onClose;
  return {
    ask: (question) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(question)),
    close: () => {
      ws.onmessage = null;
      ws.onclose = null;
      ws.close();
    },
  };
}
