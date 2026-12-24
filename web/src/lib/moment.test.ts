import { expect, test } from "vitest";
import { parseGame } from "./game";
import { decisivePly } from "./moment";

const ply = (pgn: string) => decisivePly(parseGame(pgn), pgn);

test("the biggest swing of the evaluation is the turning point", () => {
  const pgn = `[White "A"]
[Black "B [x]"]

1. e4 { [%eval 0.3] [%clk 0:10:00] } 1... e5 { [%eval 0.2] } 2. Bc4 { [%eval 0.1] } (2. Nf3 { [%eval -9] } 2... Nc6 { [%eval 9] }) 2... Nc6 { [%eval 0.2] } 3. Qh5 { [%eval -0.3] } 3... Nf6 { [%eval #1] } 4. Qxf7# 1-0`;
  expect(ply(pgn)).toBe(6);
});

test("marks count when there are no evaluations", () => {
  expect(ply("1. f3 e5 2. g4?? Qh4# 0-1")).toBe(3);
  expect(ply("1. e4 e5! 2. Nf3 $3 Nc6 *")).toBe(3);
});

test("a level game opens after its opening, a short one at its end, a line at the start", () => {
  const shuffle = Array.from({ length: 12 }, (_, i) => (i % 2 ? "Ng1 Ng8" : "Nf3 Nf6")).join(" ");
  expect(ply(`[Result "1/2-1/2"]\n\n${shuffle} 1/2-1/2`)).toBe(20);
  expect(ply('[Result "1-0"]\n\n1. e4 e5 2. Qh5 Ke7 3. Qxe5# 1-0')).toBe(5);
  expect(ply("1. e4 e5 *")).toBe(0);
  expect(ply(`1. e4 { [%eval 0.2] } e5 { [%eval 0.3] } *`)).toBe(0);
});
