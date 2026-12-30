import { describe, expect, it } from "vitest";
import { START_FEN, nodesAlong, mainlineEnd, parseGame } from "@/lib/game";
import { type Evaluation, expected, gameAccuracy, improves, judge, moveAccuracy, phaseStarts, rate, summarise } from "./report-score";

const cp = (value: number, best: string | null = null): Evaluation => ({ cp: value, mate: null, best });
const mate = (moves: number, best: string | null = null): Evaluation => ({ cp: null, mate: moves, best });
const line = (pgn: string) => {
  const tree = parseGame(pgn);
  return nodesAlong(tree, mainlineEnd(tree, []));
};

describe("accuracy", () => {
  it("follows the published curve", () => {
    // 103.1668 · e^(−0.04354 · loss) − 3.1669 + 1, worked out by hand.
    expect(moveAccuracy(50, 40)).toBeCloseTo(64.58, 1);
    expect(moveAccuracy(80, 40)).toBeCloseTo(15.91, 1);
    expect(moveAccuracy(50, 50)).toBe(100);
    expect(moveAccuracy(40, 70)).toBe(100);
    expect(moveAccuracy(100, 0)).toBe(0);
  });

  it("is perfect without losses and blames only the player who erred", () => {
    const quiet = Array.from({ length: 21 }, () => cp(20));
    expect(gameAccuracy(quiet, "white")).toEqual({ white: 100, black: 100 });
    const blunder = quiet.map((e, i) => (i >= 6 ? cp(600) : e));
    const { white, black } = gameAccuracy(blunder, "white");
    expect(white).toBe(100);
    expect(black).toBeLessThan(80);
    // The same evaluations with Black to move first.
    expect(gameAccuracy(blunder, "black").black).toBe(100);
  });

  it("has no value for a player without moves", () => {
    expect(gameAccuracy([cp(0), cp(0)], "white")).toEqual({ white: 100, black: null });
    expect(gameAccuracy([], "white")).toEqual({ white: null, black: null });
  });
});

describe("verdicts", () => {
  it("change with a deeper result of an engine window only", () => {
    const known = { ...cp(20, "e2e4"), depth: 18 };
    expect(improves({ ...cp(90, "d2d4"), depth: 17, live: true }, known)).toBe(false);
    expect(improves({ ...cp(90, "d2d4"), depth: 18, live: true }, known)).toBe(false);
    const live = { ...cp(90, "d2d4"), depth: 19, live: true };
    expect(improves(live, known)).toBe(true);
    expect(improves(live, live)).toBe(false);
    expect(improves({ ...live, cp: 80 }, live)).toBe(true);
  });

  it("rates by lost expected score", () => {
    expect([0, 4.9, 5, 9.9, 10, 14.9, 15].map((loss) => rate(loss, false))).toEqual(["good", "good", "inaccuracy", "inaccuracy", "mistake", "mistake", "blunder"]);
    expect(rate(12, true)).toBe("best");
  });

  it("knows who is mated", () => {
    expect(expected(mate(0), "white")).toBe(0);
    expect(expected(mate(0), "black")).toBe(100);
    expect(expected(mate(-2), "white")).toBe(0);
  });

  it("judges each move from its player's side", () => {
    const moves = line("1. f3 e5 2. g4 Qh4# 0-1");
    const evaluations = [cp(20, "e2e4"), cp(-60, "e7e5"), cp(-60, "e2e4"), mate(-1, "d8h4"), mate(0)];
    const verdicts = judge(moves, START_FEN, evaluations);
    expect(verdicts.map((v) => [v?.colour, v?.quality])).toEqual([["white", "inaccuracy"], ["black", "best"], ["white", "blunder"], ["black", "best"]]);
    expect(verdicts[2]?.loss).toBeGreaterThan(40);
    expect(verdicts[3]?.loss).toBe(0);
  });

  it("counts an unfinished analysis up to its first gap", () => {
    const moves = line("1. e4 e5 2. Nf3 Nc6 *");
    const evaluations = [cp(20), cp(20), cp(20), null, cp(20)];
    const starts = phaseStarts([START_FEN, ...moves.map((m) => m.fen)]);
    const { white, black } = summarise(judge(moves, START_FEN, evaluations), evaluations, START_FEN, starts);
    expect([white.counts.good, black.counts.good]).toEqual([1, 1]);
    expect(white.loss).toBe(0);
    expect(white.phases).toEqual({ opening: 0, middlegame: null, endgame: null });
  });
});

describe("phases", () => {
  it("starts the endgame with six pieces left", () => {
    expect(phaseStarts([START_FEN, "r2qk2r/ppp2ppp/8/8/8/8/PPP2PPP/R2QK2R w KQkq - 0 12", "3rk3/8/8/8/8/8/8/3RK3 w - - 0 40"])).toEqual({ middlegame: null, endgame: 1 });
    expect(phaseStarts([START_FEN, "r1bqk2r/ppp2ppp/2n5/8/8/2N5/PPP2PPP/R1BQK2R w KQkq - 0 12"])).toEqual({ middlegame: 1, endgame: null });
  });
});
