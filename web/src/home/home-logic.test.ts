import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import de from "@/locales/de/home.json";
import en from "@/locales/en/home.json";
import { describeLine, emptyTree, isLegalFen, mainlineEnd, nodesAlong, parseGame, position } from "@/lib/game";
import type { Board } from "@/lib/state";
import { lastBoard } from "./home-actions";
import { LUCENA, dayNumber, endgames, pick } from "./home-endgames";
import { keyPly, moveLabel, place, scoreText, surname } from "./home-games";
import { pause } from "./home-replay";

const classics = readFileSync("../server/demo/classics.pgn", "utf8")
  .split(/\n\n(?=\[Event )/)
  .map((pgn) => {
    const tree = parseGame(pgn);
    return { tree, moves: nodesAlong(tree, mainlineEnd(tree, [])) };
  });

describe("position of the day", () => {
  it("has legal positions, legal solutions and texts in both languages", () => {
    for (const { id, fen, solution } of endgames) {
      expect(isLegalFen(fen), id).toBe(true);
      expect(position(fen).isEnd(), id).toBe(false);
      expect(describeLine(fen, [solution]), id).toHaveLength(1);
      for (const texts of [en, de] as Record<string, string>[]) {
        expect(texts[`home.endgame.${id}`], id).toBeTruthy();
        expect(texts[`home.endgame.${id}.idea`], id).toBeTruthy();
      }
    }
    expect(new Set(endgames.map((e) => e.fen)).size).toBe(endgames.length);
  });

  it("changes at local midnight and starts over at the end of the list", () => {
    const evening = dayNumber(new Date(2026, 11, 24, 23, 59));
    expect(dayNumber(new Date(2026, 11, 24, 0, 1))).toBe(evening);
    expect(dayNumber(new Date(2026, 11, 25, 0, 1))).toBe(evening + 1);
    expect(pick(["a", "b", "c"], 4)).toBe("b");
    expect(pick(["a", "b", "c"], -1)).toBe("c");
  });
});

describe("classics", () => {
  it("stops each game at its famous move", () => {
    const shown = classics.flatMap(({ tree, moves }) => {
      if (tree.start === LUCENA) return [];
      const row = { white: tree.headers.White ?? "", date: (tree.headers.Date ?? "").replace(/\./g, "-") };
      const key = keyPly(row, moves);
      return [`${surname(row.white)} ${moveLabel(key)}${moves[key - 1]?.san}`];
    });
    expect(shown).toEqual([
      "Morphy 16.Qb8+",
      "Anderssen 22.Qf6+",
      "Anderssen 21.Qxd7+",
      "Rotlewi 22…Rxc3",
      "Reti 9.Qd8+",
      "Lasker 11.Qxh7+",
      "Byrne 17…Be6",
      "Fischer 38.Rxf6",
      "Deep Blue 8.Nxe6",
      "Kasparov 24.Rxd4",
      "Carlsen 50.Qh6+",
    ]);
  });

  it("falls back to a brilliant move, then to two thirds of the game", () => {
    const moves = classics[0]?.moves ?? [];
    expect(keyPly({ white: "Nobody", date: "1858" }, moves)).toBe(31);
    expect(keyPly({ white: "Nobody", date: "" }, moves.slice(0, 9))).toBe(6);
  });

  it("includes the Lucena position", () => {
    expect(classics.filter((c) => c.tree.start === LUCENA)).toHaveLength(1);
  });
});

it("shortens names, places and results", () => {
  expect(surname("Fischer, Robert James")).toBe("Fischer");
  expect(surname("Deep Blue")).toBe("Deep Blue");
  expect(place("Wijk aan Zee NED")).toBe("Wijk aan Zee");
  expect(place("?")).toBe("");
  expect(scoreText("1/2-1/2")).toBe("½–½");
  expect(scoreText("*")).toBe("");
});

it("gives the reader more time for comments and at the end", () => {
  const plain = pause({ comment: "", nags: [] }, false);
  expect(pause({ comment: "", nags: [1] }, false)).toBeGreaterThan(plain);
  expect(pause({ comment: "Bxf6 loses.", nags: [] }, false)).toBeGreaterThan(plain);
  expect(pause(undefined, true)).toBeGreaterThan(plain);
});

it("offers the last board only when something is on it", () => {
  const empty: Board = { tree: emptyTree(), path: [], flipped: false, dirty: false };
  const lucena: Board = { ...empty, tree: emptyTree(LUCENA) };
  expect(lastBoard({ 1: empty }, 1)).toBeUndefined();
  expect(lastBoard({ 1: empty, 2: lucena }, 1)).toBe(2);
  expect(lastBoard({ 1: lucena, 2: lucena }, 2)).toBe(2);
});
