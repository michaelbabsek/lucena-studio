import { expect, it } from "vitest";
import { parseGame } from "@/lib/game";
import { detailsOf, headersOf, isoDate, pgnDate } from "./save-headers";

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

it("writes required headers first, keeps others and drops empty ones", () => {
  const details = { ...detailsOf(parseGame("1. e4 *")), White: " A ", Date: "1910" };
  expect(Object.entries(headersOf({ ECO: "B00", WhiteElo: "2000" }, details))).toEqual([
    ["Event", "?"], ["Site", "?"], ["Date", "1910.??.??"], ["Round", "?"], ["White", "A"], ["Black", "?"], ["Result", "*"], ["ECO", "B00"],
  ]);
});
