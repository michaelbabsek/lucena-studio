import { expect, it } from "vitest";
import { START_FEN, emptyTree, parseGame } from "@/lib/game";
import { type PitLine, type Reply, arrange, isProvisional, keyOf, labelled, onLine, pathOf, placeOf, progress, qualityOf, quietFrom, stepAt, typicalMistake } from "./pitfalls-logic";

const reply = (uci: string, percent: number, loss: number, best = false): Reply => ({ uci, san: uci, percent, loss, best, cp: 0, mate: null, answer: null });
const line = (moves: string, gain: number, replies: Reply[] = []): PitLine => ({
  moves: moves.split(" ").map((uci) => ({ uci, san: uci })),
  gain,
  price: 0,
  cost: 0,
  reach: 50,
  cp: 0,
  mate: null,
  depth: 14,
  quiet: false,
  steps: [{ at: moves.split(" ").length, gain, mistake: 40, replies }],
});

it("keeps the open row in its place while the others follow the server", () => {
  const [a, b, c] = [line("e2e4", 3), line("d2d4", 2), line("c2c4", 1)];
  const keys = (list: PitLine[]) => list.map(keyOf);
  expect(arrange([a, b, c], [c, a, b], null)).toEqual([c, a, b]);
  const better = line("d2d4", 9);
  const next = arrange([a, b, c], [better, c, a], "d2d4");
  expect(keys(next)).toEqual(["c2c4", "d2d4", "e2e4"]);
  expect(next[1]).toBe(better);
  // The search has given it up, but somebody is reading it.
  expect(keys(arrange([a, b, c], [c, a], "d2d4"))).toEqual(["c2c4", "d2d4", "e2e4"]);
});

it("calls the numbers of the quick look provisional", () => {
  expect([8, 11, 12, 22].map((depth) => isProvisional({ depth }))).toEqual([true, true, false, false]);
});

it("names the most frequent mistake, not the largest one", () => {
  const replies = [reply("a", 40, 0, true), reply("b", 25, 6), reply("c", 20, 12), reply("d", 5, 60)];
  expect(typicalMistake(line("e2e4", 1, replies))?.uci).toBe("b");
  expect(typicalMistake(line("e2e4", 1, replies.slice(0, 2)))?.uci).toBe("b");
  expect(typicalMistake(line("e2e4", 1, replies.slice(0, 1)))).toBeUndefined();
  expect(replies.map(qualityOf)).toEqual(["best", "inaccuracy", "mistake", "blunder"]);
});

it("numbers moves from any point of a line", () => {
  const text = (from: number) => labelled(START_FEN, ["e2e4", "e7e5", "g1f3"], from).map((m) => m.label + m.san);
  expect([text(0), text(1), text(2)]).toEqual([["1.e4", "e5", "2.Nf3"], ["1…e5", "2.Nf3"], ["2.Nf3"]]);
});

it("finds the searched position again, also in a variation", () => {
  const tree = parseGame("1. e4 e5 (1... c5 2. Nf3) 2. Nf3 *");
  const place = placeOf(tree, [0, 1, 0]);
  expect(place.moves).toEqual(["e2e4", "c7c5", "g1f3"]);
  expect(pathOf(tree, place)).toEqual([0, 1, 0]);
  expect(pathOf(parseGame("1. d4 *"), place)).toBeNull();
  expect(pathOf(emptyTree("4k3/8/8/8/8/8/8/4K2R w K - 0 1"), { ...place, moves: [] })).toBeNull();
});

it("knows how far the board has come on a line", () => {
  const place = { start: START_FEN, moves: ["e2e4", "e7e5"], fen: "" };
  const line = ["g1f3", "b8c6", "d2d4"];
  const on = (...moves: string[]) => progress(place, line, { ...place, moves });
  expect(on("e2e4", "e7e5")).toEqual({ at: 0 });
  expect(on("e2e4", "e7e5", "g1f3", "b8c6")).toEqual({ at: 2 });
  expect(on("e2e4", "e7e5", "g1f3", "d7d6", "d2d4")).toEqual({ at: 1, reply: "d7d6" });
  expect(on("e2e4")).toBeNull();
  expect(on("d2d4", "d7d5", "g1f3")).toBeNull();
});

it("knows where the entries begin that only fill up a list", () => {
  const from = (...quiet: boolean[]) => quietFrom(quiet.map((q) => ({ quiet: q })));
  expect([from(), from(false, false), from(false, true, true), from(true, true)]).toEqual([-1, -1, 1, 0]);
  // The row the user reads may stay among the others.
  expect(from(true, false, true)).toBe(2);
});

it("counts a position to a line only near it", () => {
  const place = { start: START_FEN, moves: ["e2e4", "e7e5"], fen: "" };
  const on = (...moves: string[]) => onLine(place, ["g1f3", "b8c6", "d2d4"], { ...place, moves: [...place.moves, ...moves] });
  expect(on()).toBe(true);
  expect(on("g1f3", "b8c6", "d2d4")).toBe(true);
  expect(on("g1f3", "d7d6", "d2d4")).toBe(true);
  expect(on("g1f3", "d7d6", "d2d4", "e5d4")).toBe(false);
  expect(onLine(place, ["g1f3"], { ...place, moves: ["e2e4"] })).toBe(false);
});

it("shows the decision that was last on the way, before it the first one", () => {
  const steps = [1, 3].map((at) => ({ at, gain: 1, mistake: 20, replies: [] }));
  const at = (n: number) => stepAt({ ...line("a b c", 1), steps }, n)?.at;
  expect([0, 1, 2, 3].map(at)).toEqual([1, 1, 1, 3]);
});
