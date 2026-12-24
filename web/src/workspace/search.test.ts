import { describe, expect, it } from "vitest";
import { containsWords, englishOpening, highlight, longestWord, match, rank } from "./search";

const labels = (query: string, ...texts: string[]) => rank(query, texts.map((label) => ({ label })), 9).map((r) => r.label);

describe("match", () => {
  it("prefers the start of the text, then words, then parts of words", () => {
    expect(labels("game", "Endgames", "Games", "New game", "Pregame")).toEqual(["Games", "New game", "Pregame", "Endgames"]);
  });
  it("prefers the shorter of two equally good texts", () => {
    expect(labels("explorer", "Explorer of all the openings", "Explorer")).toEqual(["Explorer", "Explorer of all the openings"]);
  });
  it("needs every word, in any order", () => {
    expect(match("opening prepare", "Prepare opening")).not.toBeNull();
    expect(match("opening train", "Prepare opening")).toBeNull();
  });
  it("finds initials and skipped letters, but nothing arbitrary", () => {
    expect(match("po", "Prepare opening")?.marks).toEqual([[0, 1], [8, 9]]);
    expect(match("stckf", "Stockfish 19")).not.toBeNull();
    expect(match("xyz", "Prepare opening")).toBeNull();
    expect(match("gne", "Prepare opening")).toBeNull();
  });
  it("ignores accents and case and keeps positions", () => {
    expect(match("eroffnung", "Meine Eröffnung")?.marks).toEqual([[6, 15]]);
    expect(match("GRÜN", "Grünfeld")?.marks).toEqual([[0, 4]]);
  });
  it("ranks hidden words below visible ones", () => {
    const found = rank("dark", [{ label: "Appearance", extra: "dark light" }, { label: "Dark" }], 9);
    expect(found.map((f) => f.label)).toEqual(["Dark", "Appearance"]);
    expect(found[1]?.marks).toEqual([]);
  });
  it("returns nothing for an empty query", () => {
    expect(match("  ", "Games")).toBeNull();
  });
});

it("translates German opening names, also half-typed ones", () => {
  expect(englishOpening("Sizilianisch Najdorf")).toBe("sicilian Najdorf");
  expect(englishOpening("sizil")).toBe("sicilian");
  expect(englishOpening("Königsindische Verteidigung")).toBe("king's indian");
  expect(englishOpening("Caro")).toBe("Caro");
});

it("finds games by both players and by first name", () => {
  expect(longestWord("Magnus Carlsen 2026")).toBe("Carlsen");
  expect(containsWords("magnus carl", "Carlsen, Magnus – Nepo")).toBe(true);
  expect(containsWords("carlsen caruana", "Carlsen, Magnus – Nepo")).toBe(false);
});

it("cuts highlighted parts without losing text", () => {
  expect(highlight("New game", [[0, 2], [1, 3], [4, 5]])).toEqual([
    { text: "Ne", hit: true },
    { text: "w", hit: true },
    { text: " ", hit: false },
    { text: "g", hit: true },
    { text: "ame", hit: false },
  ]);
});
