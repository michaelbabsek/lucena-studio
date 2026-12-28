import { beforeEach, expect, it, vi } from "vitest";
import type { Analyse, Answer } from "../session";
import { Conversation, parseInfo, prepare } from "./uci";

const question = (id: number, more: Partial<Analyse> = {}): Analyse => ({ type: "analyse", id, moves: [], lines: 1, threads: 1, ...more });
let sent: string[];
let answers: Answer[];
let talk: Conversation;

beforeEach(() => {
  vi.useFakeTimers();
  [sent, answers] = [[], []];
  talk = new Conversation((c) => sent.push(c), (a) => answers.push(a), 4);
  sent = [];
});
const info = (rank: number, cp: number, depth = 9) => talk.hear(`info depth ${depth} multipv ${rank} score cp ${cp} nodes 5 nps 100 pv e7e5`);

it("reads scores from White's point of view and skips bounds", () => {
  const text = "info depth 20 seldepth 30 multipv 2 score cp 35 nodes 900 nps 1000 hashfull 1 tbhits 0 time 9 pv e2e4 e7e5";
  expect(parseInfo(text, true)).toEqual({ rank: 2, depth: 20, cp: 35, mate: null, nps: 1000, nodes: 900, pv: ["e2e4", "e7e5"] });
  expect(parseInfo(text, false)?.cp).toBe(-35);
  expect(parseInfo("info depth 9 score mate -2 pv a7a6", false)).toMatchObject({ mate: 2, cp: null });
  expect(Object.is(parseInfo("info depth 1 score cp 0 pv a7a6", false)?.cp, 0)).toBe(true);
  expect(parseInfo("info depth 9 score cp 3 lowerbound pv e2e4", true)).toBeNull();
  expect(parseInfo("info depth 0 score mate 0", true)).toBeNull();
  expect(parseInfo("info string NNUE evaluation", true)).toBeNull();
});

it("only passes on positions and moves that exist", () => {
  expect(prepare(question(1, { moves: ["e2e4"] }))).toMatchObject({ position: "position startpos moves e2e4", white: false });
  const castling = "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1";
  expect(prepare(question(1, { start: castling, moves: ["e1g1"] })).position).toBe(`position fen ${castling} moves e1g1`);
  expect(() => prepare(question(1, { moves: ["e2e5"] }))).toThrow("illegal move e2e5");
  expect(() => prepare(question(1, { start: "nonsense\nquit" }))).toThrow("invalid position");
});

it("waits for the engine and sets options once", () => {
  talk.ask(question(1, { lines: 3, threads: 99, depth: 18 }));
  expect(sent).toEqual([]);
  talk.hear("readyok");
  expect(sent).toEqual(["setoption name MultiPV value 3", "setoption name Threads value 4", "position startpos", "go depth 18"]);
  expect(answers).toEqual([{ type: "started", id: 1, threads: 4 }]);
  talk.hear("bestmove e2e4");
  sent = [];
  talk.ask(question(2, { lines: 3, threads: 4 }));
  expect(sent).toEqual(["position startpos", "go infinite"]);
});

it("lets Stockfish divide its time itself when there is a clock", () => {
  talk.hear("readyok");
  sent = [];
  talk.ask(question(1, { depth: 3, clock: { white: 180_000.4, black: -5, increment: 0 } }));
  expect(sent.at(-1)).toBe("go wtime 180000 btime 1 winc 0 binc 0");
});

it("sends the variations of a depth together, in order and not too often", () => {
  talk.hear("readyok");
  talk.ask(question(1, { lines: 2 }));
  answers = [];
  info(2, 10);
  info(1, 20);
  vi.advanceTimersByTime(15);
  expect(answers).toMatchObject([{ type: "info", id: 1, lines: [{ rank: 1 }, { rank: 2 }] }]);
  for (let depth = 10; depth < 20; depth++) info(1, 20, depth);
  vi.advanceTimersByTime(100);
  expect(answers).toHaveLength(1);
  vi.advanceTimersByTime(20);
  expect(answers[1]).toMatchObject({ lines: [{ depth: 19 }] });
  info(1, 30, 20);
  talk.hear("bestmove e2e4");
  expect(answers.slice(2)).toMatchObject([{ type: "info", lines: [{ depth: 20 }] }, { type: "done", id: 1 }]);
});

it("ends a search before the next one begins, and never mixes their results", () => {
  talk.hear("readyok");
  talk.ask(question(1));
  sent = [];
  info(1, 50);
  talk.ask(question(2, { lines: 5 }));
  talk.ask(question(3, { lines: 4, moves: ["e2e4"] }));
  info(1, 60);
  vi.advanceTimersByTime(500);
  expect(sent).toEqual(["stop"]);
  talk.hear("bestmove e2e4");
  expect(sent.slice(1)).toEqual(["setoption name MultiPV value 4", "setoption name Threads value 1", "position startpos moves e2e4", "go infinite"]);
  expect(answers).toEqual([{ type: "started", id: 1, threads: 1 }, { type: "done", id: 1 }, { type: "started", id: 3, threads: 1 }]);
  talk.ask({ type: "stop" });
  talk.hear("bestmove e7e5");
  expect(answers.at(-1)).toEqual({ type: "done", id: 3 });
  expect(sent.at(-1)).toBe("stop");
});

it("reports what goes wrong once", () => {
  talk.hear("readyok");
  talk.ask(question(1, { moves: ["e2e5"] }));
  expect(answers).toEqual([{ type: "error", message: "illegal move e2e5" }]);
  talk.ask(question(2));
  talk.ask({ type: "stop" });
  vi.advanceTimersByTime(10_000);
  talk.fail("later");
  expect(answers.slice(2)).toEqual([{ type: "error", message: "Stockfish did not answer in time" }]);
});
