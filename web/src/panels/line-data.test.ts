import { expect, it } from "vitest";
import { nodeAt, parseGame } from "@/lib/game";
import { type Move, linePgn, moveLabel } from "./line-data";

it("writes a line as a game", () => {
  const line = "e4 c5 Nf3 e6".split(" ").map((san): Move => ({ san, uci: san }));
  expect(linePgn(line)).toContain("1.e4 c5 2.Nf3 e6 *");
  expect(nodeAt(parseGame(linePgn(line)), [0, 0, 0, 0])?.san).toBe("e6");
});

it("numbers a black move only where it stands alone", () => {
  expect([moveLabel(4, false), moveLabel(5, true), moveLabel(5, false)]).toEqual(["3.", "3…", ""]);
});
