import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Line } from "@/lib/engine";
import type { Analyse, Question } from "./session";
import { startUci, Translator } from "./uci";

/** Workers that only write down what they are told. */
class Fake {
  static all: Fake[] = [];
  told: unknown[] = [];
  ended = false;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string; preventDefault: () => void }) => void) | null = null;
  constructor(readonly url: string | URL) {
    Fake.all.push(this);
  }
  postMessage(data: unknown) {
    this.told.push(data);
  }
  terminate() {
    this.ended = true;
  }
}
const later = () => new Promise((resolve) => setTimeout(resolve));

let list: Response;
beforeEach(() => {
  Fake.all = [];
  list = Response.json([{ id: "stockfish" }, { id: "maia3-5m", network: "maia 5.pt" }, { id: "lc0", network: "t1.pb.gz" }]);
  vi.stubGlobal("Worker", Fake);
  vi.stubGlobal("fetch", async () => list);
});
afterEach(() => vi.unstubAllGlobals());

function translator() {
  const [asked, said, ended]: [Question[], string[], string[]] = [[], [], []];
  return { t: new Translator((q) => asked.push(q), (l) => said.push(l), (m) => ended.push(m)), asked, said, ended };
}
const line = (rank: number, score: Partial<Line>, pv: string): Line => ({ rank, depth: 7, cp: null, mate: null, nps: 900, nodes: 40, pv: pv.split(" "), ...score });

test("a search is asked for and its scores are those of the side to move", () => {
  const { t, asked, said } = translator();
  for (const command of ["uci", "setoption name MultiPV value 2", "setoption name Threads value 4", "isready"]) t.tell(command);
  expect(said.splice(0)).toEqual(["uciok", "readyok"]);
  t.tell("position startpos moves e2e4");
  t.tell("go movetime 500");
  expect(asked).toEqual([{ type: "analyse", id: 1, moves: ["e2e4"], lines: 2, threads: 1, time: 500 }]);
  t.hear({ type: "loading", share: 1 });
  t.hear({ type: "started", id: 1, threads: 1 });
  t.hear({ type: "info", id: 1, lines: [line(1, { cp: 30 }, "e7e5 g1f3"), line(2, { mate: -3 }, "c7c5")] });
  t.hear({ type: "done", id: 1 });
  expect(said.splice(0)).toEqual(["info depth 7 multipv 1 score cp -30 nodes 40 nps 900 pv e7e5 g1f3", "info depth 7 multipv 2 score mate 3 nodes 40 nps 900 pv c7c5", "bestmove e7e5"]);

  // Black begins, so after one move it is White's turn.
  const start = "4k3/8/8/8/8/8/4P3/4K3 b - - 0 1";
  t.tell(`position fen ${start} moves e8e7`);
  t.tell("go depth 5");
  expect(asked[1]).toMatchObject({ id: 2, start, moves: ["e8e7"], depth: 5, time: undefined });
  t.hear({ type: "info", id: 2, lines: [line(1, { cp: 55 }, "e2e4")] });
  expect(said.splice(0)[0]).toContain("score cp 55 ");
});

test("a search goes on until it is stopped", () => {
  const { t, asked, said } = translator();
  t.tell("stop");
  t.tell("position startpos");
  t.tell("go infinite");
  t.tell("stop");
  expect(asked).toMatchObject([{ type: "analyse", moves: [], depth: undefined, time: undefined }, { type: "stop" }]);
  t.hear({ type: "done", id: 1 });
  t.tell("go wtime 9000 btime 8000 winc 100 binc 200");
  expect(asked[2]).toMatchObject({ clock: { white: 9000, black: 8000, increment: 100 } });
  expect(said).toEqual(["bestmove 0000"]);
});

test("Maia is asked ahead and answers in order", () => {
  const { t, asked, said } = translator();
  for (const [elo, move] of [[900, "e2e4"], [2000, "d2d4"]] as const) {
    t.tell(`setoption name Elo value ${elo}`);
    t.tell(`position startpos moves ${move}`);
    t.tell("go nodes 1");
  }
  expect((asked as Analyse[]).map(({ id, elo, moves }) => [id, elo, moves[0]])).toEqual([[1, 900, "e2e4"], [2, 2000, "d2d4"]]);
  t.hear({ type: "policy", id: 1, moves: [{ uci: "e7e5", san: "e5", percent: 60.004 }, { uci: "c7c5", san: "c5", percent: 39.996 }] });
  t.hear({ type: "done", id: 1 });
  t.hear({ type: "policy", id: 2, moves: [] });
  t.hear({ type: "done", id: 2 });
  expect(said).toEqual(["info string e7e5  (P: 60.00%)", "info string c7c5  (P: 40.00%)", "bestmove e7e5", "bestmove 0000"]);
});

test("a network runs in its own worker until it is closed or fails", async () => {
  const [said, ended]: [string[], string[]] = [[], []];
  const start = (id: string) => startUci(id, (l) => said.push(l), (m) => ended.push(m));
  const maia = start("maia3-5m");
  maia.send("position startpos");
  maia.send("go nodes 1");
  await later();
  const worker = Fake.all[0] as Fake;
  expect(worker.told).toEqual([{ type: "start", network: "/data/networks/maia%205.pt", queue: true }, expect.objectContaining({ type: "analyse", id: 1 })]);
  worker.onmessage?.({ data: { type: "error", message: "the graphics processor stopped working" } });
  worker.onmessage?.({ data: { type: "error", message: "again" } });
  maia.send("uci");
  await later();
  expect([worker.ended, ended.splice(0), said]).toEqual([true, ["the graphics processor stopped working"], []]);

  list = Response.json([]);
  start("lc0");
  await later();
  expect(ended.splice(0)).toEqual(["there is no network for lc0"]);

  list = Response.json([{ id: "lc0", network: "t1.pb.gz" }]);
  start("lc0").close();
  await later();
  expect([Fake.all.length, Fake.all[1]?.ended, ended]).toEqual([2, true, []]);
});

test("Stockfish needs memory that threads share, and then speaks for itself", async () => {
  const [said, ended]: [string[], string[]] = [[], []];
  const start = () => startUci("stockfish", (l) => said.push(l), (m) => ended.push(m));
  start();
  await later();
  expect(ended.splice(0)).toEqual(["this page has no memory that threads can share"]);

  vi.stubGlobal("crossOriginIsolated", true);
  // Never arrives.
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  const engine = start();
  engine.send("uci");
  const program = Fake.all[0] as Fake;
  expect(program.told).toEqual(["uci"]);
  program.onmessage?.({ data: "uciok" });
  program.onmessage?.({ data: "Aborted(OOM)" });
  program.onmessage?.({ data: "more" });
  expect([said, ended, program.ended]).toEqual([["uciok"], ["Aborted(OOM)"], true]);
});
