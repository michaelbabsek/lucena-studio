import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { START_FEN, emptyTree, fenAt, isLegalFen, nodeAt, parseGame, toPgn } from "@/lib/game";
import { boardOf, boards, state } from "@/lib/state";
import { ENDGAMES } from "./play-endgames";
import { type Session, ending, flagged, goalFrom, isMating, look, pickHuman, pickLine, spoiled, thinkingTime } from "./play-rules";
import { type Start, begin, checkFlag, drop, finish, followBoard, goOn, loadMatches, markSlip, matches, occupied, onlyLine, pauseClock, reply, resign, restore, runClock, sessionOf, setupOf, takeBack, timeLeft } from "./play-session";

const start = (extra: Partial<Start> = {}): Start => ({ kind: "game", side: "white", engine: "maia3-79m", headers: { White: "You", Black: "Maia" }, line: { tree: emptyTree(), path: [] }, ...extra });
const fenOn = (board: number) => fenAt(boardOf(board).tree, boardOf(board).path);
const move = (board: number, uci: string) => {
  expect(boards.play(board, uci)).toBe(true);
  followBoard(board);
};
const session = (board: number) => sessionOf(board) as Session;
const position = (fen: string) => ({ tree: emptyTree(fen), path: [] });

beforeEach(async () => {
  vi.spyOn(api, "setting").mockResolvedValue(null);
  vi.spyOn(api, "saveSetting").mockResolvedValue(new Response());
  await loadMatches();
  matches.set({ games: {}, progress: {}, own: [] });
  state.set({ boards: {}, active: 1 });
});

describe("the opponent", () => {
  it("answers a move on the board, once", () => {
    begin(1, start());
    move(1, "e2e4");
    const fen = fenOn(1);
    expect(reply(1, fen, "e7e5")).toBe(true);
    expect(reply(1, fen, "c7c5")).toBe(false);
    expect(session(1).moves).toEqual(["e2e4", "e7e5"]);
    expect(boardOf(1).tree.children[0]?.children).toHaveLength(1);
  });

  it("never moves while the user pages through the game", () => {
    begin(1, start());
    move(1, "e2e4");
    const fen = fenOn(1);
    boards.step(1, "first");
    followBoard(1);
    expect(look(session(1), boardOf(1)).at).toBe("away");
    expect(reply(1, fen, "e7e5")).toBe(false);
    expect(reply(1, START_FEN, "d2d4")).toBe(false);
    expect(session(1).moves).toEqual(["e2e4"]);
    boards.step(1, "last");
    expect(reply(1, fen, "e7e5")).toBe(true);
    boards.step(1, "previous");
    boards.step(1, "previous");
    boards.step(1, "next");
    followBoard(1);
    expect(session(1).moves).toEqual(["e2e4", "e7e5"]);
  });

  it("ignores variations tried in earlier positions and moves made for the opponent", () => {
    begin(1, start());
    move(1, "e2e4");
    boards.go(1, []);
    move(1, "d2d4");
    expect(session(1).moves).toEqual(["e2e4"]);
    boards.go(1, [0]);
    move(1, "a7a6");
    expect(look(session(1), boardOf(1)).at).toBe("away");
    boards.go(1, [0]);
    expect(reply(1, fenOn(1), "e7e5")).toBe(true);
    expect(session(1).moves).toEqual(["e2e4", "e7e5"]);
  });

  it("keeps games on several boards apart", () => {
    begin(1, start());
    begin(2, start({ side: "black" }));
    expect(boardOf(2).flipped).toBe(true);
    expect(reply(2, START_FEN, "d2d4")).toBe(true);
    expect(session(1).moves).toEqual([]);
    move(1, "e2e4");
    boards.activate(2);
    expect(reply(1, fenOn(1), "c7c5")).toBe(true);
    expect(state.get().active).toBe(2);
    expect(session(2).moves).toEqual(["d2d4"]);
    expect(fenOn(2)).toContain("/3P4/");
  });

  it("stays silent when the board shows another game, which can be brought back", () => {
    begin(1, start());
    move(1, "e2e4");
    const fen = fenOn(1);
    boards.load(1, parseGame("1. d4 d5"), { path: [0] });
    expect(look(session(1), boardOf(1)).at).toBe("gone");
    expect(reply(1, fen, "e7e5")).toBe(false);
    restore(1, 3);
    expect(sessionOf(1)).toBeUndefined();
    expect(fenOn(3)).toBe(fen);
    expect(reply(3, fen, "e7e5")).toBe(true);
  });
});

describe("a game", () => {
  it("goes on from the position on the board without the old continuation", () => {
    const tree = parseGame("1. e4 e5 2. Nf3 (2. f4 exf4) 2... Nc6 *");
    begin(1, start({ side: "black", line: onlyLine(tree, [0, 0, 1]) }));
    expect(session(1)).toMatchObject({ moves: ["e2e4", "e7e5", "f2f4"], from: 3 });
    expect(nodeAt(boardOf(1).tree, [0, 0])?.children).toHaveLength(1);
    expect(nodeAt(boardOf(1).tree, [0, 0, 0])?.children).toHaveLength(0);
    takeBack(1);
    expect(session(1).moves).toHaveLength(3);
  });

  it("takes back the user's move together with the answer", () => {
    begin(1, start());
    move(1, "e2e4");
    reply(1, fenOn(1), "e7e5");
    move(1, "g1f3");
    takeBack(1);
    expect(session(1).moves).toEqual(["e2e4", "e7e5"]);
    takeBack(1);
    expect(session(1).moves).toEqual([]);
    expect(boardOf(1)).toMatchObject({ path: [], tree: { children: [] } });
  });

  it("ends with mate and writes the result into the game", () => {
    begin(1, start({ side: "black" }));
    for (const [theirs, mine] of [["f2f3", "e7e5"], ["g2g4", "d8h4"]] as const) {
      reply(1, fenOn(1), theirs);
      move(1, mine);
    }
    expect(session(1).over).toEqual({ result: "0-1", reason: "mate" });
    expect(toPgn(boardOf(1).tree)).toContain('[Result "0-1"]');
    expect(occupied(1)).toBe(true);
  });

  it("can be resigned once", () => {
    begin(1, start());
    resign(1);
    finish(1, { result: "1-0", reason: "mate" });
    expect(session(1).over).toEqual({ result: "0-1", reason: "resigned" });
  });

  it("knows the draws", () => {
    const end = (fen: string) => ending(emptyTree(fen), [])?.reason;
    expect(end("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")).toBe("stalemate");
    expect(end("7k/8/6K1/8/8/8/8/6N1 b - - 0 1")).toBe("material");
    expect(end("7k/8/6K1/8/8/8/8/6R1 b - - 100 90")).toBe("fifty");
    const shuffle = parseGame("1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8 *");
    const path = Array.from({ length: 8 }, () => 0);
    expect(ending(shuffle, path.slice(1))).toBeNull();
    expect(ending(shuffle, path)?.reason).toBe("repetition");
  });

  it("charges the clock only for the side to move and stops it with the window", () => {
    vi.useFakeTimers();
    begin(1, start({ clock: { white: 60_000, black: 60_000, increment: 2000 } }));
    runClock(1);
    vi.advanceTimersByTime(5000);
    expect(timeLeft(1, "white")).toBe(60_000);
    move(1, "e2e4");
    vi.advanceTimersByTime(3000);
    expect(timeLeft(1, "black")).toBe(57_000);
    reply(1, fenOn(1), "e7e5");
    expect(session(1).clock).toMatchObject({ white: 60_000, black: 59_000 });
    // The game keeps the times, also when it is put back on a board.
    const pgn = () => toPgn(boardOf(1).tree).replace(/\s+/g, " ");
    const played = "1. e4 { [%clk 0:01:00] } e5 { [%clk 0:00:59] }";
    expect(pgn()).toContain(played);
    expect(pgn()).toContain('[TimeControl "60+2"]');
    boards.clear(1);
    restore(1, 1);
    expect(pgn()).toContain(played);
    vi.advanceTimersByTime(1000);
    pauseClock(1);
    vi.advanceTimersByTime(90_000);
    checkFlag(1);
    expect(timeLeft(1, "white")).toBe(59_000);
    runClock(1);
    vi.advanceTimersByTime(59_000);
    checkFlag(1);
    expect(session(1).over).toEqual({ result: "0-1", reason: "time" });
    vi.useRealTimers();
    expect(flagged("7k/8/6K1/8/8/8/8/6R1 w - - 0 1", "white").result).toBe("1/2-1/2");
  });
});

describe("an exercise", () => {
  const lucena = { kind: "endgame", engine: "stockfish", endgame: "lucena", goal: "win" } as const;

  it("waits after a slip and goes back to the position before it", () => {
    begin(1, start({ ...lucena, line: position("6K1/8/2k5/1p6/8/8/8/7R w - - 0 1") }));
    const before = fenOn(1);
    move(1, "h1h2");
    markSlip(1);
    expect(session(1).slip).toEqual({ san: "Rh2", number: 1 });
    expect(reply(1, fenOn(1), "b5b4")).toBe(false);
    takeBack(1);
    expect(fenOn(1)).toBe(before);
    expect(session(1)).toMatchObject({ moves: [], slip: undefined, slips: 1 });
  });

  it("accepts a better move played directly on the board and keeps the slip as a variation", () => {
    begin(1, start({ ...lucena, line: position("6K1/8/2k5/1p6/8/8/8/7R w - - 0 1") }));
    move(1, "h1h2");
    markSlip(1);
    boards.step(1, "previous");
    followBoard(1);
    expect(session(1).slip).toBeDefined();
    move(1, "h1h5");
    expect(session(1)).toMatchObject({ moves: ["h1h5"], slip: undefined, slips: 1 });
    expect(boardOf(1).tree.children.map((n) => n.san)).toEqual(["Rh5", "Rh2"]);
    expect(reply(1, fenOn(1), "c6b6")).toBe(true);
  });

  it("counts as solved with only a lone king left, but not after giving the win away", () => {
    const line = position("7R/3P4/8/8/8/8/1K5r/3k4 w - - 0 1");
    const play = () => {
      move(1, "h8h2");
      reply(1, fenOn(1), "d1e1");
    };
    begin(1, start({ ...lucena, line }));
    play();
    expect(session(1).over).toEqual({ result: "1-0", reason: "technique" });
    expect(matches.get().progress.lucena).toEqual({ tries: 1, solved: true, clean: true });
    expect(occupied(1)).toBe(false);
    drop(1);
    expect(occupied(1)).toBe(false);
    begin(1, start({ ...lucena, endgame: "other", line }));
    goOn(1);
    play();
    expect(session(1).over).toBeUndefined();
    expect(matches.get().progress.other).toEqual({ tries: 1, solved: false, clean: false });
  });

  it("judges scores with room for wavering", () => {
    expect([goalFrom(490), goalFrom(-147), goalFrom(-99_990)]).toEqual(["win", "draw", "none"]);
    expect([spoiled("win", 300), spoiled("win", 0), spoiled("draw", -150), spoiled("draw", -600), spoiled("none", -900)]).toEqual([false, true, false, true, false]);
  });

  it("does not mistrust a mate with bishops as long as they are safe", () => {
    expect(isMating("8/8/8/3k4/8/8/8/2B1KB2 b - - 0 1", "white")).toBe(true);
    expect(isMating("8/8/8/3k4/8/8/8/2B1K3 b - - 0 1", "white")).toBe(false);
    expect(isMating("8/8/4p3/3k4/8/8/8/R3K3 b - - 0 1", "white")).toBe(false);
  });

  it("offers only legal positions with unique names", () => {
    expect(ENDGAMES.filter((e) => !isLegalFen(e.fen))).toEqual([]);
    expect(new Set(ENDGAMES.map((e) => e.id)).size).toBe(ENDGAMES.length);
  });
});

describe("the choice of a move", () => {
  const chances = [{ uci: "a", san: "a", percent: 60 }, { uci: "b", san: "b", percent: 30 }, { uci: "c", san: "c", percent: 1 }];
  it("follows the probabilities of people without the rare moves", () => {
    expect([0, 0.6, 0.7, 0.9999].map((r) => pickHuman(chances, r))).toEqual(["a", "a", "b", "b"]);
    expect(pickHuman([], 0.5)).toBeUndefined();
  });
  it("varies only between moves of the same value, seen from the side to move", () => {
    const line = (uci: string, cp: number | null, mate: number | null = null) => ({ rank: 1, depth: 4, nps: null, nodes: null, cp, mate, pv: [uci] });
    const lines = [line("a", -40), line("b", -30), line("c", 90)];
    expect([pickLine(lines, "black", 0), pickLine(lines, "black", 0.99), pickLine(lines, "white", 0.99)]).toEqual(["a", "b", "c"]);
    expect(pickLine([line("m", null, -2), line("q", -900)], "black", 0.99)).toBe("m");
  });
  it("answers obvious moves faster and respects a short clock", () => {
    const usual = { legal: 30, recapture: false, ply: 30 };
    expect(thinkingTime({ ...usual, recapture: true }, 0.5)).toBeLessThan(thinkingTime(usual, 0.5));
    expect(thinkingTime({ ...usual, remaining: 3000 }, 1)).toBeLessThan(400);
  });
});

describe("a rematch", () => {
  const clock = { white: 12_000, black: 900, increment: 3000 };
  it("has the time of the start, not what is left of it", () => {
    expect(setupOf({ engine: "maia", elo: 1700, clock, headers: { TimeControl: "300+3" } })).toEqual({ engine: "maia", elo: 1700, time: "5+3" });
    expect(setupOf({ engine: "stockfish", clock, headers: { TimeControl: "30+0" } })).toEqual({ engine: "stockfish", time: "0.5+0" });
  });
  it("knows both engines and a game without a clock", () => {
    expect(setupOf({ engine: "lc0", rival: { engine: "maia", elo: 900 }, headers: {} })).toEqual({ white: { engine: "maia", elo: 900 }, black: { engine: "lc0" }, time: "" });
  });
});
