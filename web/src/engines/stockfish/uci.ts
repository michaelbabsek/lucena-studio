// The conversation with Stockfish, apart from how it runs. Like `session` in server/src/engine.rs.
import { Chess } from "chessops/chess";
import { INITIAL_FEN, makeFen, parseFen } from "chessops/fen";
import { parseUci } from "chessops/util";
import type { Line } from "@/lib/engine";
import type { Analyse, Answer, Question } from "../session";

/** Results are passed on at most this often, in milliseconds. */
const FLUSH = 120;
/** Stockfish prints the variations of one depth back to back; this keeps them in one update. */
const GROUP = 15;
/** So long a stopped search may take to end. */
const STOP = 10_000;
/** Megabytes for positions already seen. */
const HASH = 128;

interface Job {
  question: Analyse;
  position: string;
  white: boolean;
}

/** Plays the moves through, so that Stockfish only ever reads positions that exist. */
export function prepare(question: Analyse): Job {
  const start = question.start ?? INITIAL_FEN;
  const pos = parseFen(start).chain((setup) => Chess.fromSetup(setup)).unwrap(
    (p) => p,
    () => {
      throw new Error("invalid position");
    },
  );
  const from = question.start ? `fen ${makeFen(pos.toSetup())}` : "startpos";
  for (const text of question.moves) {
    const move = parseUci(text);
    if (!move || !pos.isLegal(move)) throw new Error(`illegal move ${text.slice(0, 8)}`);
    pos.play(move);
  }
  const moves = question.moves.length ? ` moves ${question.moves.join(" ")}` : "";
  return { question, position: `position ${from}${moves}`, white: pos.turn === "white" };
}

/** Reads `info depth … score … pv …`. Bounds and lines without a variation are ignored. */
export function parseInfo(text: string, white: boolean): Line | null {
  const words = text.trim().split(/\s+/);
  if (words.shift() !== "info") return null;
  const line: Line = { rank: 1, depth: 0, cp: null, mate: null, nps: null, nodes: null, pv: [] };
  // 0 - 0 and not -0.
  const seen = (n: number) => (white ? n : 0 - n);
  for (let i = 0; i < words.length; i++) {
    const word = words[i] as string;
    if (word === "string" || word === "lowerbound" || word === "upperbound") return null;
    if (word === "pv") {
      line.pv = words.slice(i + 1, i + 41);
      break;
    }
    if (!["depth", "multipv", "nps", "nodes", "cp", "mate"].includes(word)) continue;
    const value = Number(words[++i]);
    if (!Number.isInteger(value)) return null;
    if (word === "multipv") line.rank = value;
    else if (word === "cp" || word === "mate") line[word] = seen(value);
    else line[word as "depth" | "nps" | "nodes"] = value;
  }
  return line.pv.length && (line.cp !== null || line.mate !== null) ? line : null;
}

const between = (low: number, value: number, high: number) => Math.max(low, Math.min(high, Math.trunc(value) || low));

function go({ clock, depth }: Analyse): string {
  const time = (ms: number) => between(1, ms, 86_400_000);
  if (clock) return `go wtime ${time(clock.white)} btime ${time(clock.black)} winc ${between(0, clock.increment, 3_600_000)} binc ${between(0, clock.increment, 3_600_000)}`;
  return depth === undefined ? "go infinite" : `go depth ${between(1, depth, 99)}`;
}

/** Asks one question after the other. Nothing is sent that Stockfish must not hear while it calculates. */
export class Conversation {
  private ready = false;
  private failed = false;
  private current: Job | null = null;
  private next: Job | null = null;
  private stopping: ReturnType<typeof setTimeout> | null = null;
  private due: ReturnType<typeof setTimeout> | null = null;
  private flushed = Number.NEGATIVE_INFINITY;
  private lines = new Map<number, Line>();
  private applied = "";

  constructor(
    private readonly send: (command: string) => void,
    private readonly post: (answer: Answer) => void,
    /** Threads that the computer has. */
    private readonly most: number,
  ) {
    send("uci");
    send(`setoption name Hash value ${HASH}`);
    send("isready");
  }

  ask(question: Question) {
    if (this.failed) return;
    this.next = null;
    if (question.type === "analyse") {
      try {
        this.next = prepare(question);
      } catch (e) {
        this.post({ type: "error", message: (e as Error).message });
      }
    }
    if (this.current && !this.stopping) {
      this.clear();
      this.send("stop");
      this.stopping = setTimeout(() => this.fail("Stockfish did not answer in time"), STOP);
    }
    this.begin();
  }

  /** What Stockfish printed. */
  hear(text: string) {
    if (this.failed) return;
    if (text.startsWith("Aborted(")) return this.fail(text);
    if (text === "readyok") {
      this.ready = true;
      return this.begin();
    }
    if (!this.current) return;
    if (text.startsWith("bestmove")) return this.end(this.current);
    const line = parseInfo(text, this.current.white);
    if (!line || this.stopping) return;
    this.lines.set(line.rank, line);
    this.due ??= setTimeout(() => this.flush(), Math.max(GROUP, this.flushed + FLUSH - performance.now()));
  }

  /** The engine is gone. Everything after this is ignored. */
  fail(message: string) {
    if (this.failed) return;
    this.failed = true;
    this.clear();
    this.post({ type: "error", message });
  }

  private clear() {
    if (this.due !== null) clearTimeout(this.due);
    if (this.stopping !== null) clearTimeout(this.stopping);
    this.due = this.stopping = null;
    this.lines.clear();
  }

  private flush() {
    if (this.due !== null) clearTimeout(this.due);
    this.due = null;
    if (!this.current || !this.lines.size) return;
    const lines = [...this.lines.values()].sort((a, b) => a.rank - b.rank);
    this.lines.clear();
    this.flushed = performance.now();
    this.post({ type: "info", id: this.current.question.id, lines });
  }

  private end(job: Job) {
    if (!this.stopping) this.flush();
    this.clear();
    this.current = null;
    this.post({ type: "done", id: job.question.id });
    this.begin();
  }

  private begin() {
    if (!this.ready || this.current || !this.next) return;
    const job = this.next;
    this.next = null;
    this.current = job;
    const { id, lines } = job.question;
    const threads = between(1, job.question.threads, this.most);
    const options = [`setoption name MultiPV value ${between(1, lines, 10)}`, `setoption name Threads value ${threads}`];
    if (options.join() !== this.applied) options.forEach(this.send);
    this.applied = options.join();
    this.send(job.position);
    this.send(go(job.question));
    this.post({ type: "started", id, threads });
  }
}
