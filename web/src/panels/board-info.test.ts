import { expect, it } from "vitest";
import { START_FEN, emptyTree, play, updateNode } from "@/lib/game";
import { diagramSvg } from "./board-diagram";
import { bestHint, boardLayout, material, typedMove } from "./board-info";

it("counts captured pieces and does not take a promotion for a capture", () => {
  expect(material(START_FEN, START_FEN)).toEqual({ white: { taken: "", lead: 0 }, black: { taken: "", lead: 0 } });
  // White lost a pawn and a knight, Black a queen.
  expect(material(START_FEN, "rnb1kbnr/pppppppp/8/8/8/8/PPPPPPP1/RNBQKB1R w KQkq - 0 1")).toEqual({
    white: { taken: "q", lead: 5 },
    black: { taken: "np", lead: 0 },
  });
  expect(material("4k3/P7/8/8/8/8/8/4K3 w - - 0 1", "Q3k3/8/8/8/8/8/8/4K3 b - - 0 1").black.taken).toBe("");
});

it("reads typed moves in English and German", () => {
  expect(typedMove(START_FEN, "Nf3")).toBe("g1f3");
  expect(typedMove(START_FEN, " 1. Sf3 ")).toBe("g1f3");
  expect(typedMove("4k3/8/8/8/8/8/8/4K2R w K - 0 10", "10. 0-0")).toBe("e1h1");
  expect(typedMove("4k3/P7/8/8/8/8/8/4K3 w - - 0 1", "a8=D+")).toBe("a7a8q");
  expect(typedMove(START_FEN, "Sf6")).toBeUndefined();
});

it("plays typed castling", () => {
  const tree = emptyTree("4k3/8/8/8/8/8/8/4K2R w K - 0 1");
  expect(play(tree, [], typedMove(tree.start, "O-O") as string)?.tree.children[0]?.san).toBe("O-O");
});

it("prefers Stockfish and ignores hints for other positions", () => {
  const hint = (family: string, fen: string, cp: number | null) => ({ family, fen, cp, mate: null, uci: "e2e4" });
  expect(bestHint([hint("maia", "a", null), hint("lc0", "a", 10), hint("stockfish", "a", 20)], "a")?.family).toBe("stockfish");
  expect(bestHint([hint("maia", "a", null), hint("stockfish", "b", 20)], "a")).toBeUndefined();
});

it("puts the details beside the board only where that makes the board larger", () => {
  expect(boardLayout(480, 560)).toEqual({ side: false, size: 440 });
  expect(boardLayout(487, 406)).toEqual({ side: true, size: 320 });
  // Same size either way: the names stay above and below.
  expect(boardLayout(470, 400).side).toBe(false);
  expect(boardLayout(300, 700)).toEqual({ side: false, size: 264 });
});

it("draws a complete picture without outside references", () => {
  const svg = diagramSvg({ fen: START_FEN, flipped: false, lastMove: "e2e4", shapes: [{ from: "g1", to: "f3" }, { from: "a1" }], coordinates: true }, (c) => c);
  expect(svg.match(/<g transform="translate/g)).toHaveLength(32);
  expect(svg).not.toMatch(/href|url\(|NaN|undefined/);
});

it("keeps comments on the start position", () => {
  expect(updateNode(emptyTree(), [], { comment: "x" }).comment).toBe("x");
});
