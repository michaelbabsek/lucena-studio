import { expect, it } from "vitest";
import { START_FEN, emptyTree, play, updateNode } from "@/lib/game";
import { diagramSvg } from "./board-diagram";
import { bestHint, boardLayout, gauge, material, typedMove } from "./board-info";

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
  // A result from the report only fills a gap.
  expect(bestHint([{ ...hint("stockfish", "a", 20), quiet: true }, hint("lc0", "a", 10)], "a")?.family).toBe("lc0");
});

it("writes a short number into the bar", () => {
  const on = { over: false, check: false, turn: "white" } as const;
  const text = (cp: number | null, mate: number | null = null) => gauge({ fen: "", uci: "", family: "stockfish", cp, mate }, on)?.text;
  expect([text(0), text(-134), text(996), text(1240), text(null, -3)]).toEqual(["0.0", "1.3", "10", "12", "#3"]);
  expect(gauge(undefined, on)).toBeNull();
  expect(gauge(undefined, { over: true, check: true, turn: "white" })).toEqual({ share: 0, text: "0–1" });
  expect(gauge(undefined, { over: true, check: false, turn: "white" })).toEqual({ share: 50, text: "½" });
});

it("puts the details beside the board only where that makes the board larger", () => {
  expect(boardLayout(494, 560)).toEqual({ side: false, size: 440 });
  expect(boardLayout(501, 406)).toEqual({ side: true, size: 320 });
  // Same size either way: the names stay above and below.
  expect(boardLayout(484, 400).side).toBe(false);
  expect(boardLayout(314, 700)).toEqual({ side: false, size: 264 });
});

it("draws a complete picture without outside references", () => {
  const svg = diagramSvg({ fen: START_FEN, flipped: false, lastMove: "e2e4", shapes: [{ from: "g1", to: "f3" }, { from: "a1" }], coordinates: true }, (c) => c);
  expect(svg.match(/<g transform="translate/g)).toHaveLength(32);
  expect(svg).not.toMatch(/href|url\(|NaN|undefined/);
});

it("keeps comments on the start position", () => {
  expect(updateNode(emptyTree(), [], { comment: "x" }).comment).toBe("x");
});
