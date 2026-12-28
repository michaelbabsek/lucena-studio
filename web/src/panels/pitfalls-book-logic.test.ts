import { expect, it } from "vitest";
import { addLine, readBook } from "@/lib/book";
import { mainlineEnd, nodesAlong } from "@/lib/game";
import { type Idea, decisionsIn, decisionsOf, missing, nodesOf, positionsIn, requestOf } from "./pitfalls-book-logic";

const move = (uci: string) => ({ uci, san: uci });
const idea = (at: number, ...moves: string[]): Idea => ({ at, played: move("f1b5"), moves: moves.map(move), cost: 10, better: 1.8, gain: 2, before: 0.2, reach: 24, depth: 15, quiet: false, steps: [] });
const { tree } = readBook("1. e4 e5 (1... c5 2. Nf3) 2. Nf3 (2. Bc4) Nc6 3. Bb5 *\n\n1. Nf3 Nc6 2. e4 e5 *");

it("asks about every position in which the repertoire has a move, in every way that leads there", () => {
  const white = decisionsOf(tree, "white");
  expect(white.map((d) => [d.line.map((n) => n.san).join(" "), d.played])).toEqual([
    ["", ["e2e4", "g1f3"]],
    ["e4 e5", ["g1f3", "f1c4"]],
    ["e4 c5", ["g1f3"]],
    ["Nf3 Nc6", ["e2e4"]],
    ["e4 e5 Nf3 Nc6", ["f1b5"]],
    // Another way to the last one, after all positions.
    ["Nf3 Nc6 e4 e5", ["f1b5"]],
  ]);
  expect(positionsIn(white)).toBe(5);
  expect(decisionsOf(tree, "white", 2)).toHaveLength(2);
  expect(decisionsOf(tree, "black").map((d) => d.played)).toEqual([["e7e5", "c7c5"], ["b8c6"], ["b8c6"], ["e7e5"]]);
  expect(decisionsOf(readBook("*").tree, "white")).toEqual([]);
});

it("sends moves and never the repertoire itself", () => {
  const settings = { engine: "maia", elo: 1500, pace: "classical" as const, delta: 50, lines: 10 };
  const sent = requestOf({ book: { id: 7, side: "white" }, settings, decisions: decisionsOf(tree, "white", 2) });
  expect(sent).toEqual({ ...settings, side: "white", decisions: [{ start: null, moves: [], played: ["e2e4", "g1f3"] }, { start: null, moves: ["e2e4", "e7e5"], played: ["g1f3", "f1c4"] }] });
});

it("asks about every move of one side in a game, whatever led to it", () => {
  const { tree: game } = readBook("1. e4 e5 2. Nf3 Nc6 *");
  const moves = nodesAlong(game, mainlineEnd(game, []));
  const white = decisionsIn(game.start, moves, "white");
  expect(white.map((d) => [d.line.length, d.path, d.played])).toEqual([[0, [], ["e2e4"]], [2, [0, 0], ["g1f3"]]]);
  expect(decisionsIn(game.start, moves, "black").map((d) => d.played)).toEqual([["e7e5"], ["b8c6"]]);
  const settings = { engine: "maia", elo: 1500, pace: "classical" as const, delta: 50, lines: 10 };
  const sent = requestOf({ book: { id: "game", side: "white", certain: true }, settings, decisions: white });
  expect(sent.decisions[1]).toEqual({ start: moves[1]?.fen, moves: [], played: ["g1f3"] });
});

it("adds an idea beside the move of the repertoire", () => {
  const all = decisionsOf(tree, "white");
  const found = idea(4, "f1c4", "f8c5", "b2b4");
  const decision = all[4]!;
  expect(missing(tree, decision, found)).toBe(3);
  const next = addLine(tree, nodesOf(decision, found.moves.map((m) => m.uci))).tree;
  expect(missing(next, decision, found)).toBe(0);
  expect(decisionsOf(next, "white").find((d) => d.line.length === 4)?.played).toEqual(["f1b5", "f1c4"]);
  // A move that is not possible ends the line instead of breaking it.
  expect(nodesOf(decision, ["a1a8"])).toHaveLength(4);
});
