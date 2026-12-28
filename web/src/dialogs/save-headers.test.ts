import { expect, it } from "vitest";
import { parseGame } from "@/lib/game";
import { detailsOf, headersOf, isoDate, nameProblem, pgnDate, withHeaders } from "./save-headers";

it("reads complete and partial dates", () => {
  expect(["17.5.1910", "1910-05-17", "1910-05", "1910", ""].map(pgnDate)).toEqual(["1910.05.17", "1910.05.17", "1910.05.??", "1910.??.??", "????.??.??"]);
  expect(["1910-13", "31.2.2020", "May"].map(pgnDate)).toEqual([null, null, null]);
  expect(["1910.05.17", "1910.??.??", ""].map(isoDate)).toEqual(["1910-05-17", "1910", ""]);
});

it("fills in the result of a finished game", () => {
  expect(detailsOf(parseGame("1. f3 e5 2. g4 Qh4# *")).Result).toBe("0-1");
  expect(detailsOf(parseGame("1. f3 e5 *")).Result).toBe("*");
  expect(detailsOf(parseGame('[Result "1/2-1/2"]\n\n1. f3 e5 1/2-1/2')).Result).toBe("1/2-1/2");
});

it("writes required headers first, keeps those of the position and drops empty ones", () => {
  const old = { FEN: "8/8/8/8/8/8/8/K1k5 w - - 0 1", SetUp: "1", ECO: "B00", WhiteElo: "2000", Annotator: "Lind" };
  const details = { ...detailsOf({ ...parseGame("1. e4 *"), headers: old }), White: " A ", Date: "1910", WhiteElo: "" };
  expect(details.others).toEqual([{ name: "Annotator", value: "Lind" }]);
  const others = [{ name: " WhiteTitle ", value: "GM" }, { name: "Annotator", value: " " }];
  expect(Object.entries(headersOf(old, { ...details, others }))).toEqual([
    ["Event", "?"], ["Site", "?"], ["Date", "1910.??.??"], ["Round", "?"], ["White", "A"], ["Black", "?"], ["Result", "*"], ["ECO", "B00"], ["WhiteTitle", "GM"], ["SetUp", "1"], ["FEN", old.FEN],
  ]);
});

it("names what is wrong with another header", () => {
  const others = [{ name: "Team", value: "A" }, { name: "team", value: "B" }, { name: "Größe", value: "x" }, { name: "fen", value: "x" }, { name: "", value: "" }];
  expect(others.map((_, i) => nameProblem(others, i))).toEqual([null, "taken", "invalid", "taken", null]);
});

it("changes headers without touching the moves", () => {
  const moves = "1. e4 { [%clk 1:30:00] [not a \"header\"] 1-0 } e5 $1 (1... c5 { a\n\nb })";
  const pgn = `[White "A \\"x\\""]\n[Result "1-0"]\n\n${moves} 1-0\n`;
  expect(withHeaders(pgn, { White: 'B "y" \\', Result: "1/2-1/2" })).toBe(`[White "B \\"y\\" \\\\"]\n[Result "1/2-1/2"]\n\n${moves} 1/2-1/2\n`);
  expect(parseGame(withHeaders(pgn, { White: 'B "y"', Result: "0-1" })).headers.White).toBe('B "y"');
  expect(withHeaders('[FEN "x"]\n\n*\n', { Result: "0-1" })).toBe('[Result "0-1"]\n\n0-1\n');
});
