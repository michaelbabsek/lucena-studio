// The engines as programs that speak UCI, for the Rust code in the worker of the page (wasm/src/engine.rs). Stockfish
// speaks it by itself; for Lc0 and Maia it is translated into the messages of `session.ts` and back.
import { type Analyse, type Answer, canShare, launch, listen, NO_THREADS, type Question } from "./session";
import { startProgram } from "./stockfish/program";

export interface UciEngine {
  send(line: string): void;
  close(): void;
}

/** `onLine` gets every line the engine prints. `onEnd` is called once if it fails or cannot run here, never after `close`. */
export function startUci(id: string, onLine: (line: string) => void, onEnd: (message: string) => void): UciEngine {
  let over = false;
  let engine: UciEngine | null = null;
  const close = () => {
    over = true;
    engine?.close();
  };
  const say = (line: string) => {
    if (!over) onLine(line);
  };
  const end = (message: string) => {
    if (over) return;
    close();
    onEnd(message);
  };
  if (id !== "stockfish") engine = translated(id, say, end);
  else if (canShare()) engine = startProgram(say, end);
  // Nobody has the engine yet at this moment.
  else queueMicrotask(() => end(NO_THREADS));
  return {
    send: (line) => {
      if (!over) engine?.send(line);
    },
    close,
  };
}

function translated(id: string, say: (line: string) => void, end: (message: string) => void): UciEngine {
  let closed = false;
  const starting = launch(id, true);
  const translator = new Translator((question) => void starting.then((worker) => worker.postMessage(question), () => {}), say, end);
  starting.then(
    (worker) => (closed ? worker.terminate() : listen(worker, (answer) => translator.hear(answer))),
    (e: unknown) => end(e instanceof Error ? e.message : String(e)),
  );
  return {
    send: (line) => translator.tell(line),
    close: () => {
      closed = true;
      void starting.then((worker) => worker.terminate(), () => {});
    },
  };
}

/** Milliseconds, as in `go movetime 500`. */
type Limits = Partial<Record<"depth" | "movetime" | "wtime" | "btime" | "winc" | "binc", number>>;

/** Reads commands and writes what a UCI engine would answer. It says `readyok` at once; the first search waits for the network. */
export class Translator {
  private start: string | undefined;
  private moves: string[] = [];
  private lines = 1;
  private elo: number | undefined;
  private count = 0;
  /** Searches that have not ended, the oldest first. `sign` turns a score for White into one for the side to move. */
  private readonly jobs: { id: number; sign: 1 | -1; best?: string }[] = [];

  constructor(
    private readonly ask: (question: Question) => void,
    private readonly say: (line: string) => void,
    private readonly end: (message: string) => void,
  ) {}

  tell(line: string): void {
    const [command, ...words] = line.trim().split(/\s+/);
    if (command === "uci") this.say("uciok");
    else if (command === "isready") this.say("readyok");
    else if (command === "setoption") this.option(words.join(" "));
    else if (command === "position") this.position(words);
    else if (command === "go") this.go(words);
    else if (command === "stop" && this.jobs.length) this.ask({ type: "stop" });
  }

  hear(answer: Answer): void {
    if (answer.type === "error") return this.end(answer.message);
    const job = this.jobs[0];
    if (!job || answer.type === "loading" || answer.id !== job.id) return;
    if (answer.type === "info") {
      for (const { rank, depth, cp, mate, nps, nodes, pv } of answer.lines) {
        const score = mate !== null ? `mate ${mate * job.sign}` : `cp ${(cp ?? 0) * job.sign}`;
        this.say(`info depth ${depth} multipv ${rank} score ${score} nodes ${nodes ?? 0} nps ${nps ?? 0} pv ${pv.join(" ")}`);
        if (rank === 1) job.best = pv[0];
      }
    } else if (answer.type === "policy") {
      for (const { uci, percent } of answer.moves) this.say(`info string ${uci}  (P: ${percent.toFixed(2)}%)`);
      job.best = answer.moves[0]?.uci;
    } else if (answer.type === "done") {
      this.jobs.shift();
      this.say(`bestmove ${job.best ?? "0000"}`);
    }
  }

  /** Threads and memory are the business of the browser. */
  private option(text: string): void {
    const [, name, value] = /^name (.+?) value (.+)$/.exec(text) ?? [];
    const number = Number(value);
    if (!Number.isInteger(number)) return;
    if (name?.toLowerCase() === "multipv") this.lines = Math.max(1, number);
    if (name?.toLowerCase() === "elo") this.elo = number;
  }

  private position(words: string[]): void {
    const end = words.indexOf("moves");
    const from = end < 0 ? words : words.slice(0, end);
    this.start = from[0] === "fen" ? from.slice(1).join(" ") : undefined;
    this.moves = end < 0 ? [] : words.slice(end + 1);
  }

  private go(words: string[]): void {
    const limits: Limits = {};
    for (const [i, word] of words.entries()) if (/^(depth|movetime|[wb](time|inc))$/.test(word)) limits[word as keyof Limits] = Number(words[i + 1]);
    const { depth, movetime: time, wtime, btime, winc = 0, binc = 0 } = limits;
    const white = (this.start?.split(" ")[1] !== "b") === (this.moves.length % 2 === 0);
    const question: Analyse = { type: "analyse", id: ++this.count, start: this.start, moves: this.moves, lines: this.lines, threads: 1, depth, time, elo: this.elo };
    if (wtime !== undefined && btime !== undefined) question.clock = { white: wtime, black: btime, increment: white ? winc : binc };
    this.jobs.push({ id: question.id, sign: white ? 1 : -1 });
    this.ask(question);
  }
}
