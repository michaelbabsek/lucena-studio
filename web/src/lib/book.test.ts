import { describe, expect, it } from "vitest";
import { addLine, containsTree, countMoves, drillsOf, hasNews, lineTo, movesFrom, pickDrill, placesOf, positionKey, readBook, takeNotes } from "./book";
import { emptyTree, parseGame, toPgn } from "./game";

const sans = (list: { san: string }[]) => list.map((n) => n.san);

describe("repertoire", () => {
  it("merges the games of a PGN into one tree and keeps comments", () => {
    const { tree, games, skipped } = readBook(`[White "Chapter 1"]\n\n1. e4 e5 2. Nf3 Nc6 *\n\n[White "Chapter 2"]\n\n1. e4 c5 {Sicilian} (1... e5 2. Bc4) 2. Nf3 *\n\n[SetUp "1"]\n[FEN "8/8/8/8/8/4k3/4p3/4K3 w - - 0 1"]\n\n*\n`);
    expect([games, skipped]).toEqual([2, 1]);
    const e4 = tree.children[0]!;
    expect(sans(e4.children)).toEqual(["e5", "c5"]);
    expect(sans(e4.children[0]!.children)).toEqual(["Nf3", "Bc4"]);
    expect(e4.children[1]!.comment).toBe("Sicilian");
    expect(countMoves(tree.children)).toBe(7);
    expect(countMoves(readBook(toPgn(tree)).tree.children)).toBe(7);
  });

  it("asks only for the user's own moves and accepts every one of them", () => {
    const { tree } = readBook("1. e4 (1. d4 d5) 1... e5 2. Nf3 (2. Bc4) *");
    expect(drillsOf(tree, "white").map((d) => sans(d.answers))).toEqual([["e4", "d4"], ["Nf3", "Bc4"]]);
    expect(drillsOf(tree, "black").map((d) => sans(d.answers))).toEqual([["e5"], ["d5"]]);
    expect(drillsOf(emptyTree(), "white")).toEqual([]);
  });

  it("knows a position by any order of moves", () => {
    const { tree } = readBook("1. d4 Nf6 2. c4 e6 3. Nc3 *\n\n1. c4 e6 2. d4 Nf6 3. Nf3 *");
    const other = parseGame("1. d4 e6 2. c4 Nf6 *");
    const end = lineTo(other, [0, 0, 0, 0]).at(-1)!;
    const places = placesOf(tree).get(positionKey(end.fen))!;
    expect(places).toHaveLength(2);
    expect(sans(movesFrom(tree, places))).toEqual(["Nc3", "Nf3"]);
    expect(drillsOf(tree, "white").filter((d) => d.key === positionKey(end.fen))).toHaveLength(1);
  });

  it("adds a line once and says how much was new", () => {
    const { tree } = readBook("1. e4 e5 *");
    const line = lineTo(parseGame("1. e4 c5 2. Nf3 {Open} d6 *"), [0, 0, 0]);
    const first = addLine(tree, line);
    expect(first.added).toBe(2);
    expect(first.path).toEqual([0, 1, 0]);
    expect(lineTo(first.tree, first.path).at(-1)!.comment).toBe("Open");
    // Only the line itself, not what follows on the board.
    expect(lineTo(first.tree, first.path).at(-1)!.children).toEqual([]);
    expect(addLine(first.tree, line)).toEqual({ tree: first.tree, path: [0, 1, 0], added: 0 });
    expect(containsTree(first.tree, parseGame("1. e4 c5 2. Nf3 *"))).toBe(true);
    expect(containsTree(first.tree, parseGame("1. e4 c5 2. Nc3 *"))).toBe(false);
  });

  it("does not ask the same position twice in a row", () => {
    const drills = drillsOf(readBook("1. e4 e5 2. Nf3 *").tree, "white");
    expect(pickDrill(drills, drills[0]!.key, 0)).toBe(drills[1]);
    expect(pickDrill(drills, undefined, 1)).toBe(drills[1]);
    expect(pickDrill(drills.slice(0, 1), drills[0]!.key, 0.5)).toBe(drills[0]);
    expect(pickDrill([], undefined)).toBeUndefined();
  });
});

describe("comments", () => {
  it("are only replaced when asked for", () => {
    const { tree } = readBook("1. e4 {Mine} e5 *");
    const line = lineTo(parseGame("1. e4 {Theirs} e5 $1 *"), [0, 0]);
    expect(lineTo(addLine(tree, line).tree, [0])[0]!.comment).toBe("Mine");
    expect(hasNews(tree, line)).toBe(true);
    const next = takeNotes(tree, line);
    expect(lineTo(next, [0, 0]).map((n) => [n.comment, n.nags])).toEqual([["Theirs", []], ["", [1]]]);
    expect(hasNews(next, line)).toBe(false);
    expect(containsTree(tree, parseGame("1. e4 {Theirs} *"))).toBe(false);
  });

  it("counts moves that cannot be read", () => {
    expect(readBook("1. e4 e5 2. Sf3 Sc6 *").unread).toBe(2);
    expect(readBook("1. e4 e5 2. Nf3 (2. Bc4) *").unread).toBe(0);
  });
});
