// How a window talks to an engine. Every engine runs in the browser, in a worker of its own, and speaks these messages.
// `uci.ts` gives the same engines to the program part, which speaks UCI.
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
  /** Milliseconds to calculate, no less. Only for Lc0. */
  time?: number;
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
}

/** The worker of an engine gets one `Start`, then `Question`s, and posts `Answer`s. */
export interface Start {
  type: "start";
  /** Where the network of the engine is, if it has one. */
  network: string;
  /** Answer every question in its order, instead of only the last one. Only for Maia. */
  queue?: boolean;
}

/** The window of the engine has a text of its own for this. */
export const NO_THREADS = "this page has no memory that threads can share";
export const canShare = () => globalThis.crossOriginIsolated === true && typeof SharedArrayBuffer !== "undefined";

/** File of the network of an engine, from the list that comes with the page. */
async function networkOf(engine: string): Promise<string> {
  const response = await fetch("/data/engines.json");
  if (!response.ok) throw new Error(`the list of engines could not be loaded (${response.status})`);
  const file = ((await response.json()) as { id: string; network?: string }[]).find(({ id }) => id === engine)?.network;
  if (!file) throw new Error(`there is no network for ${engine}`);
  return `/data/networks/${encodeURIComponent(file)}`;
}

/** Starts the worker of an engine. It loads at once and says itself what goes wrong. */
export async function launch(engine: string, queue = false): Promise<Worker> {
  if (engine === "stockfish") {
    if (!canShare()) throw new Error(NO_THREADS);
    const worker = new Worker(new URL("./stockfish/worker.ts", import.meta.url), { type: "module" });
    worker.postMessage({ type: "start", network: "" } satisfies Start);
    return worker;
  }
  const network = await networkOf(engine);
  const worker = engine.startsWith("maia3-")
    ? new Worker(new URL("./maia3/worker.ts", import.meta.url), { type: "module" })
    : new Worker(new URL("./leela/worker.ts", import.meta.url), { type: "module" });
  worker.postMessage({ type: "start", network, queue } satisfies Start);
  return worker;
}

/** Tells what a worker says, and as an error what ended it. */
export function listen(worker: Worker, onAnswer: (answer: Answer) => void): void {
  worker.onmessage = (e: MessageEvent<Answer>) => onAnswer(e.data);
  worker.onerror = (e) => {
    e.preventDefault();
    onAnswer({ type: "error", message: e.message || "the engine could not be loaded" });
  };
}

export function open(engine: string, { onOpen, onAnswer }: Listener): Session {
  let running: Worker | null = null;
  let closed = false;
  launch(engine).then(
    (worker) => {
      if (closed) return worker.terminate();
      running = worker;
      listen(worker, onAnswer);
      onOpen();
    },
    (e: unknown) => !closed && onAnswer({ type: "error", message: e instanceof Error ? e.message : String(e) }),
  );
  return {
    ask: (question) => running?.postMessage(question),
    close: () => {
      closed = true;
      running?.terminate();
    },
  };
}
