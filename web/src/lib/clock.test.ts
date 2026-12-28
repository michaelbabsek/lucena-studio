import { expect, it } from "vitest";
import { formatTime, timesAt, withClock } from "./clock";
import { parseGame } from "./game";

const at = (pgn: string, ...path: number[]) => timesAt(parseGame(pgn), path);
const LICHESS = `[TimeControl "180+2"]\n\n1. e4 { [%clk 0:03:00] } 1... e5 { [%clk 0:02:58.5] } (1... c5 2. Nf3) 2. Nf3 { [%eval 0.3] [%clk 0:02:51] } *`;

it("shows the time left after the last move of each side", () => {
  expect(at(LICHESS)).toEqual({ white: 180_000, black: 180_000 });
  expect(at(LICHESS, 0)).toEqual({ white: 180_000, black: 180_000 });
  expect(at(LICHESS, 0, 0, 0)).toEqual({ white: 171_000, black: 178_500 });
  // A variation has no times of its own.
  expect(at(LICHESS, 0, 1, 0)).toEqual({ white: 180_000, black: 180_000 });
});

it("reads times that a line break has torn apart", () => {
  expect(at("1. e4 { [%clk\n0:03:00] } 1... e5 { [%eval 0.1] [%clk\n0:02:58] } *", 0, 0)).toEqual({ white: 180_000, black: 178_000 });
});

it("knows games without times", () => {
  expect(at("1. e4 e5 *", 0)).toBeNull();
  expect(at(`[TimeControl "180+2"]\n\n1. e4 *`, 0)).toBeNull();
});

it("reads the time controls of broadcasts, which are in minutes or free text", () => {
  const start = (control: string, clk: string) => at(`[TimeControl "${control}"]\n\n1. e4 { [%clk ${clk}] } *`);
  expect(start("90+30", "1:30:56")?.black).toBe(5_400_000);
  expect(start("3+2", "0:03:01")?.black).toBe(180_000);
  expect(start("40/5400+30:1800+30", "1:30:20")?.black).toBe(5_400_000);
  expect(start("90 minutes + 30 seconds per move", "1:30:56")).toEqual({});
  expect(start("-", "0:05:00")).toEqual({});
});

it("counts down from the time spent on each move", () => {
  const pgn = `[TimeControl "300+3"]\n\n1. e4 { [%emt 0:00:05] } 1... e5 { [%emt 0:00:01] } 2. Nf3 { [%emt 0:01:03] } *`;
  expect(at(pgn, 0, 0, 0)).toEqual({ white: 238_000, black: 302_000 });
});

it("writes times for people and for PGN", () => {
  expect([5_456_000, 179_900, 60_000, 9_400, 8_000, 0].map((ms) => formatTime(ms))).toEqual(["1:30:56", "2:59", "1:00", "0:09.4", "0:08", "0:00"]);
  expect(formatTime(8_000, true)).toBe("0:08.0");
  expect(withClock("[%eval 0.2] [%clk 0:01:00]", 178_540)).toBe("[%clk 0:02:58.5] [%eval 0.2]");
  expect(withClock(undefined, 3_600_000)).toBe("[%clk 1:00:00]");
});
