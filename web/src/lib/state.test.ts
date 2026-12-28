import { expect, it } from "vitest";
import { nodeAt } from "./game";
import { boardOf, boards, state } from "./state";

it("keeps boards independent and tracks unsaved changes", () => {
  expect(boards.play(1, "e2e4", "e7e5")).toBe(true);
  expect(boards.play(2, "d2d4")).toBe(true);
  expect(boards.play(1, "e4e5")).toBe(false);
  expect(boardOf(1).path).toEqual([0, 0]);
  expect(boardOf(2).path).toEqual([0]);
  boards.saved(1, 7, { White: "A" });
  expect(boardOf(1)).toMatchObject({ stored: 7, dirty: false });
  boards.step(1, "previous");
  boards.play(1, "e7e5");
  expect(boardOf(1).dirty).toBe(false);
  boards.annotate(1, { nags: [1] });
  expect(boardOf(1).dirty).toBe(true);
  expect(nodeAt(boardOf(1).tree, [0, 0])?.nags).toEqual([1]);
});

it("takes over new headers of a stored game and keeps moves that are not saved", () => {
  boards.saved(5, 70, { White: "A" });
  boards.play(5, "e2e4");
  boards.saved(6, 71, { White: "B" });
  boards.described(70, { White: "C" });
  expect(boardOf(5)).toMatchObject({ dirty: true, tree: { headers: { White: "C" }, children: [{ uci: "e2e4" }] } });
  expect(boardOf(6).tree.headers.White).toBe("B");
});

it("steps stay inside the game", () => {
  boards.step(2, "next");
  expect(boardOf(2).path).toEqual([0]);
  boards.step(2, "first");
  boards.step(2, "previous");
  expect(boardOf(2).path).toEqual([]);
  boards.step(2, "last");
  expect(boardOf(2).path).toEqual([0]);
});

it("removes a hint without touching the others", () => {
  const hint = { fen: "f", uci: "e2e4", family: "lc0", cp: 1, mate: null };
  boards.hint(1, "a", hint);
  boards.hint(1, "b", hint);
  boards.hint(1, "a", null);
  expect(Object.keys(state.get().hints[1]!)).toEqual(["b"]);
});
