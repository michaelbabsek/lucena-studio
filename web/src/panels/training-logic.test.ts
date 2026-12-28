import { describe, expect, it } from "vitest";
import { calendar, chosenBooks, dayToIso, follow, gradeOf, moveName, plainUci, remaining, scoreText, shortfall, todayOf, toggleBook, weekday } from "./training-logic";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

describe("training", () => {
  it("grades by the help that was needed", () => {
    expect(gradeOf(0, 0, false)).toBe("clean");
    expect(gradeOf(1, 0, false)).toBe("helped");
    expect(gradeOf(0, 1, false)).toBe("helped");
    expect(gradeOf(0, 2, false)).toBe("failed");
    expect(gradeOf(0, 0, true)).toBe("failed");
  });

  it("counts what is left for today and says what is missing", () => {
    const data = { due: 7, fresh: 3, waiting: 62, exercises: 69 };
    expect([todayOf(data), todayOf(data, true)]).toEqual([10, 69]);
    expect(shortfall(data, 100)).toEqual({ small: 31, daily: true });
    expect(shortfall({ ...data, waiting: 3 }, 69)).toEqual({ small: 0, daily: false });
    expect(shortfall(data, undefined).small).toBe(0);
  });

  it("follows a line and stops at an illegal move", () => {
    expect(follow(START, ["e2e4", "e7e5", "g1f3"], 2)).toEqual({ fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2", last: "e7e5" });
    expect(follow(START, ["e2e4", "e2e4"], 2).last).toBe("e2e4");
    expect(follow(START, ["e2e4"], 0)).toEqual({ fen: START, last: undefined });
  });

  it("knows castling in both spellings", () => {
    const fen = "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1";
    expect([plainUci(fen, "e1h1"), plainUci(fen, "e1g1"), plainUci(fen, "e1a1"), plainUci(fen, "a1a7")]).toEqual(["e1g1", "e1g1", "e1c1", "a1a7"]);
  });

  it("names moves with their number", () => {
    expect(moveName(START, "g1f3")).toMatchObject({ label: "1.", san: "Nf3" });
    expect(moveName("4k3/8/8/8/8/3K4/7r/8 b - - 0 23", "h2h1")).toMatchObject({ label: "23…", san: "Rh1" });
  });

  it("shows a mate on the board", () => {
    expect(scoreText({ cp: null, mate: 0 })).toBe("#");
    expect(scoreText({ cp: -120, mate: null })).toBe("−1.20");
  });

  it("builds calendar weeks that end today", () => {
    // 2026-12-24 is a Thursday.
    const today = Date.UTC(2026, 11, 24) / 86_400_000;
    expect(weekday(today)).toBe(3);
    const weeks = calendar([{ day: today, count: 12, solved: 9 }, { day: today - 8, count: 1, solved: 1 }], today, 3);
    expect(weeks.map((w) => w.length)).toEqual([7, 7, 4]);
    expect(weeks[2]?.[3]).toEqual({ day: today, count: 12, solved: 9, level: 3 });
    expect(weeks[1]?.[2]?.level).toBe(1);
    expect(dayToIso(weeks[0]?.[0]?.day ?? 0)).toBe("2026-12-07");
  });

  it("estimates the rest only from enough progress", () => {
    expect(remaining(0.02, 10)).toBeNull();
    expect(remaining(0.5, 20)).toBe(20);
  });
});

describe("repertoires to practise", () => {
  const list = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const ids = (choice: unknown, selected: number | null = 2) => chosenBooks(list, choice, selected).map((b) => b.id);

  it("are the selected one until the user chooses", () => {
    expect(ids(undefined)).toEqual([2]);
    expect(ids(undefined, null)).toEqual([]);
    expect(ids("")).toEqual([]);
    expect(ids("3,1,9")).toEqual([1, 3]);
    expect(ids("all")).toEqual([1, 2, 3]);
    expect(chosenBooks([{ id: 5 }], "1,2", 5)).toEqual([{ id: 5 }]);
  });

  it("are ticked one by one", () => {
    expect(toggleBook(list, [{ id: 2 }], 1)).toBe("1,2");
    expect(toggleBook(list, [{ id: 2 }], 2)).toBe("");
    expect(toggleBook(list, [{ id: 1 }, { id: 2 }], 3)).toBe("all");
    expect(toggleBook(list, list, 1)).toBe("2,3");
  });
});
