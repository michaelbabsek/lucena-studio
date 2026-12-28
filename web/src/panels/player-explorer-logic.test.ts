import { expect, it } from "vitest";
import { nodeAt, parseGame } from "@/lib/game";
import { ago, movetext, numberOf, pathTo, readHeld, writeHeld } from "./player-explorer-logic";

it("writes a line as PGN", () => {
  expect(movetext(["e4", "c5", "Nf3"])).toBe("1. e4 c5 2. Nf3");
});

it("says in words how long ago something was", () => {
  const today = new Date(2026, 5, 15);
  expect(ago("2026-06-15", "en", today)).toBe("today");
  expect(ago("2026-06-10", "en", today)).toBe("5 days ago");
  expect(ago("2026-03-14", "de", today)).toBe("vor 3 Monaten");
  expect(ago("2020-01", "en", today)).toBe("6 years ago");
  expect(ago("2019", "en", today)).toBe("2019");
  expect(ago("2027-01-01", "en", today)).toBe("today");
  expect(ago("", "en", today)).toBe("");
});

it("finds a position again that another move order led to", () => {
  const line = parseGame("1. d4 Nf6 2. c4 e6");
  const fen = nodeAt(line, [0, 0, 0, 0])!.fen;
  expect(numberOf(fen)).toBe("3.");
  expect(pathTo(parseGame("1. c4 e6 2. d4 Nf6 3. Nc3"), fen)).toEqual([0, 0, 0, 0]);
  expect(pathTo(parseGame("1. e4 e5"), fen)).toEqual([]);
});

it("remembers a held position as text", () => {
  const tree = parseGame("1. e4 (1. c4 e5 2. g3) e5");
  const held = readHeld(writeHeld({ tree, path: [1, 0] }))!;
  expect(nodeAt(held.tree, held.path)?.fen).toBe(nodeAt(tree, [1, 0])?.fen);
  expect(held.tree.children[0]?.children[0]?.children).toEqual([]);
  for (const broken of [undefined, "", "{", '["no position"]', "5"]) expect(readHeld(broken)).toBeUndefined();
});
