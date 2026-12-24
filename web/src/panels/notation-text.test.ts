import { expect, it } from "vitest";
import { nodeAt, parseGame } from "@/lib/game";
import { paragraphs, pathOf, symbols } from "./notation-text";

const show = (pgn: string) => paragraphs(parseGame(pgn)).map((p) => `${"  ".repeat(p.depth)}${p.moves.map((m) => m.number + m.node.san).join(" ")}`);

it("puts variations after the move they replace and repeats the number afterwards", () => {
  expect(show("1. e4 (1. d4 d5 (1... Nf6 2. c4) 2. c4) 1... e5 2. Nf3 {fine} Nc6 *")).toEqual(["1.e4", "  1.d4 d5", "    1…Nf6 2.c4", "  2.c4", "1…e5 2.Nf3 2…Nc6"]);
});

it("keys lead back to the moves", () => {
  const tree = parseGame("1. e4 e5 (1... c5 2. Nf3 d6 (2... e6)) 2. Nf3 *");
  for (const move of paragraphs(tree).flatMap((p) => p.moves)) expect(nodeAt(tree, pathOf(move.key))).toBe(move.node);
});

it("splits long games", () => {
  const shuffle = Array.from({ length: 150 }, (_, i) => `${2 * i + 1}. Nf3 Nf6 ${2 * i + 2}. Ng1 Ng8`).join(" ");
  const list = paragraphs(parseGame(shuffle));
  expect(list.flatMap((p) => p.moves)).toHaveLength(600);
  expect(Math.max(...list.map((p) => p.moves.length))).toBeLessThanOrEqual(40);
});

it("separates marks for the move from marks for the position", () => {
  expect(symbols([1, 14, 999])).toEqual({ move: "!", position: "⩲" });
});
