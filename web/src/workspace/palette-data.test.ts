import { expect, it } from "vitest";
import type { GameRow } from "@/lib/api";
import { looksLikePgn, playersIn, readFen } from "./palette-data";

const game = (white: string, black: string) => ({ white, black, whiteElo: 2800, blackElo: null }) as GameRow;

it("reads positions with and without counters", () => {
  expect(readFen("4k3/8/8/8/8/8/4P3/4K3 b - - 3 40")).toBe("4k3/8/8/8/8/8/4P3/4K3 b - - 3 40");
  expect(readFen(" 4k3/8/8/8/8/8/4P3/4K3 ")).toBe("4k3/8/8/8/8/8/4P3/4K3 w - - 0 1");
  expect(readFen("8/8/8/8/8/8/8/8 w - - 0 1")).toBeNull();
  expect(readFen("Carlsen")).toBeNull();
});

it("tells moves from names", () => {
  expect(looksLikePgn("1. e4 c5")).toBe(true);
  expect(looksLikePgn('[Event "x"]')).toBe(true);
  expect(looksLikePgn("1.FC Nürnberg")).toBe(false);
});

it("lists each player once, the most frequent first", () => {
  const found = playersIn("carl", "mine", [game("Carlsen, M", "Carlson, B"), game("Nepo", "Carlsen, M")]);
  expect(found.map((p) => [p.name, p.games])).toEqual([["Carlsen, M", 2], ["Carlson, B", 1]]);
  expect(found[0]?.rating).toBe(2800);
});
