import { describe, expect, it } from "vitest";
import { START_FEN, boardInfo, describeLine, emptyTree, fenAt, isLegalFen, mainlineEnd, needsPromotion, nodeAt, parseGame, play, promote, remove, toPgn, updateNode } from "./game";

const line = (moves: string) => {
  let state: { tree: ReturnType<typeof emptyTree>; path: readonly number[] } = { tree: emptyTree(), path: [] };
  for (const uci of moves.split(" ")) {
    const next = play(state.tree, state.path, uci);
    if (!next) throw new Error(`illegal ${uci}`);
    state = next;
  }
  return state;
};

describe("game tree", () => {
  it("follows known moves and adds variations", () => {
    const { tree } = line("e2e4 e7e5 g1f3");
    const again = play(tree, [], "e2e4");
    expect(again?.tree).toBe(tree);
    const side = play(tree, [0], "c7c5");
    expect(side?.path).toEqual([0, 1]);
    expect(nodeAt(side!.tree, [0, 0])).toBe(nodeAt(tree, [0, 0]));
    expect(play(tree, [], "e2e5")).toBeNull();
  });

  it("accepts castling as king move and stores it that way", () => {
    const { tree, path } = line("e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 e1g1");
    expect(nodeAt(tree, path)).toMatchObject({ san: "O-O", uci: "e1g1" });
    const parsed = parseGame("1. d4 d5 2. Nc3 Nc6 3. Bf4 Bf5 4. Qd2 Qd7 5. O-O-O O-O-O *");
    const end = mainlineEnd(parsed, []);
    expect(nodeAt(parsed, end)?.uci).toBe("e8c8");
    expect(nodeAt(parsed, end.slice(0, -1))?.uci).toBe("e1c1");
  });

  it("promotes and removes variations without touching the original", () => {
    const { tree } = line("e2e4 e7e5");
    const side = play(tree, [0], "c7c5")!;
    const up = promote(side.tree, side.path);
    expect(up.path).toEqual([0, 0]);
    expect(nodeAt(up.tree, [0, 0])?.san).toBe("c5");
    expect(nodeAt(side.tree, [0, 0])?.san).toBe("e5");
    const gone = remove(up.tree, [0, 1]);
    expect(nodeAt(gone.tree, [0, 1])).toBeUndefined();
  });

  it("keeps comments, glyphs, variations and tags through PGN", () => {
    const tree = updateNode(parseGame('[White "A"]\n\n1. e4 $1 { good } 1... e5 (1... c5 { sharp }) 2. Nf3 *'), [0, 0], { comment: "solid", nags: [5] });
    const again = parseGame(toPgn(tree));
    expect(again).toEqual({ ...tree, headers: again.headers });
    expect(again.headers.White).toBe("A");
    expect(nodeAt(again, [0, 0])).toMatchObject({ comment: "solid", nags: [5] });
  });

  it("keeps custom start positions and hides clock comments", () => {
    const fen = "1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1";
    const tree = parseGame(`[FEN "${fen}"]\n\n1. Rd1+ { [%clk 0:10:00] } Ke7 *`);
    expect(tree.start).toBe(fen);
    expect(nodeAt(tree, [0])?.comment).toBe("");
    expect(parseGame(toPgn(tree)).start).toBe(fen);
  });

  it("describes engine lines and stops at nonsense", () => {
    const moves = describeLine(fenAt(line("e2e4").tree, [0]), ["e7e5", "g1f3", "a1a8"]);
    expect(moves.map((m) => m.label + m.san)).toEqual(["1…e5", "2.Nf3"]);
  });

  it("knows board facts", () => {
    expect(boardInfo(START_FEN)).toMatchObject({ turn: "white", check: false, over: false });
    expect(needsPromotion("8/P7/8/8/8/8/8/K1k5 w - - 0 1", "a7", "a8")).toBe(true);
    expect(isLegalFen("8/8/8/8/8/8/8/8 w - - 0 1")).toBe(false);
  });
});
