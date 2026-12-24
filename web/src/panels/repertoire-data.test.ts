import { describe, expect, it } from "vitest";
import { nodeAt, parseGame } from "@/lib/game";
import { type Gap, type Move, candidates, linePgn, namesOf, percentText, shortName, slot, splitSlots, suggestion, withName, worthwhile } from "./repertoire-data";

const line = (text: string): Move[] => text.split(" ").map((san) => ({ san, uci: san }));
const stat = (uci: string, white: number, draws: number, black: number) => ({ san: uci, uci, white, draws, black, averageElo: null });
const gap = (change: Partial<Gap>): Gap => ({
  fen: "", line: [], reason: "missing", reach: 0, importance: 0, share: 0, referenceGames: 0, games: 0, score: null, expected: null, moves: [], answer: null, adopted: false, strayed: [0, 0], opening: null, ...change,
});

describe("repertoire data", () => {
  it("opens a line at its last position, with the answer as next move", () => {
    const pgn = linePgn(line("e4 c5 Nf3 e6"), { san: "d4", uci: "d2d4" });
    expect(pgn).toContain("1.e4 c5 2.Nf3 e6 3.d4 *");
    const tree = parseGame(pgn);
    expect(nodeAt(tree, [0, 0, 0, 0])?.san).toBe("e6");
    expect(nodeAt(tree, [0, 0, 0, 0, 0])?.san).toBe("d4");
  });

  it("keeps own moves among the candidates, however rare they are", () => {
    const own = [
      { san: "b", uci: "b", games: 4, score: 1 },
      { san: "z", uci: "z", games: 1, score: 0 },
    ];
    const list = candidates([stat("a", 60, 20, 20), stat("c", 40, 0, 0), stat("b", 0, 0, 10)], own, "black", 1);
    expect(list.map((m) => [m.uci, m.own])).toEqual([["a", 0], ["b", 4], ["z", 1]]);
    expect(list[0]?.points).toBeCloseTo(0.3);
    expect(list[0]?.share).toBeCloseTo(100 / 150);
    expect(list[2]?.points).toBeNull();
  });

  it("suggests the own move unless it is the problem", () => {
    const list = candidates([stat("a", 1, 0, 0)], [], "white");
    const moves = [{ san: "b", uci: "b", games: 2, score: null }];
    expect(suggestion(gap({ moves }), list)?.uci).toBe("b");
    expect(suggestion(gap({ moves, reason: "weak" }), list)?.uci).toBe("a");
    expect(suggestion(gap({ moves, answer: { san: "c", uci: "c" }, reason: "strayed" }), list)?.uci).toBe("c");
    expect(suggestion(gap({}), [])).toBeUndefined();
  });

  it("suggests the usual own move if the reference does not speak against it", () => {
    const list = candidates([stat("c5", 40, 24, 36), stat("g6", 20, 10, 21), stat("a6", 30, 0, 10)], [], "black");
    const often = (uci: string) => [{ san: uci, uci, games: 147, score: 0.58 }];
    expect(suggestion(gap({ moves: often("g6"), reason: "offbeat" }), list)?.uci).toBe("g6");
    expect(suggestion(gap({ moves: often("a6"), reason: "offbeat" }), list)?.uci).toBe("c5");
    expect(suggestion(gap({ moves: often("c5"), reason: "weak" }), list)?.uci).toBe("c5");
  });

  it("does not call a rare move a gap that is played often and well", () => {
    const own = (games: number) => [{ san: "g6", uci: "g6", games, score: 0.58 }];
    const rare = gap({ reason: "offbeat", reach: 0.56, importance: 0.56 * 0.075, games: 288, score: 0.57, expected: 0.57, moves: own(147) });
    expect(worthwhile(rare)).toBe(false);
    expect(worthwhile({ ...rare, moves: own(4) })).toBe(true);
    expect(worthwhile({ ...rare, score: 0.4 })).toBe(true);
    expect(worthwhile({ ...rare, importance: 0.56 * 0.3 })).toBe(true);
    expect(worthwhile({ ...rare, reason: "weak" })).toBe(true);
  });

  it("collects several names of one player", () => {
    expect(namesOf(" Tal, Mihail;misha ;; misha")).toEqual(["Tal, Mihail", "misha"]);
    expect(withName("Tal, Mihail", "misha", false)).toBe("Tal, Mihail; misha; ");
    expect(withName("Tal, Mihail; mis", "misha", true)).toBe("Tal, Mihail; misha; ");
    expect(withName("mis", "misha", true)).toBe("misha; ");
  });

  it("finds the slots of a translated text", () => {
    expect(splitSlots(`After ${slot("line")}, 5% play ${slot("move")}.`)).toEqual(["After ", "line", ", 5% play ", "move", "."]);
  });

  it("uses the last name in sentences", () => {
    expect(["Carlsen, Magnus; DrNykterstein", "Praggnanandhaa R"].map(shortName)).toEqual(["Carlsen", "Praggnanandhaa R"]);
  });

  it("never rounds something that happens to zero", () => {
    expect([0, 0.004, 0.014, 1].map((n) => percentText(n, String))).toEqual(["0", "< 1", "1", "100"]);
  });
});
