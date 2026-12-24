import { describe, expect, it } from "vitest";
import type { EventSummary, Pairing, Round } from "./events-data";
import { columns, crossCells, dateRange, fileName, filterEvents, periods, points, sortEvents, stageName, stages } from "./events-logic";

const event = (change: Partial<EventSummary>): EventSummary => ({
  key: change.name ?? "", name: "", from: "", to: "", games: 1, players: 2, rounds: 1, averageElo: null, top: [], kind: "swiss", engines: false, complete: false, ...change,
});
const none = { text: "", minElo: 0, kind: "", period: "" } as const;
const game = (id: number, white: number, black: number, result: string): Pairing => ({ id, board: null, white, black, result, eco: "", plies: 40 });
const round = (name: string, games: Pairing[], change: Partial<Round> = {}): Round => ({ number: null, name, extra: false, from: "", to: "", boards: games.length, games, ...change });

describe("tournament list", () => {
  const list = [
    event({ name: "Trophée Adim", to: "2026-04-10", averageElo: 2450, games: 28, top: [{ name: "Carlsen, Magnus", title: "GM", elo: 2840 }] }),
    event({ name: "Biel Open", to: "2026-07-20", averageElo: 2300, games: 90 }),
    event({ name: "TCEC Cup", to: "2026-05-02", averageElo: 3600, games: 90, engines: true, kind: "knockout" }),
  ];
  const names = (events: EventSummary[]) => events.map((e) => e.name);

  it("finds names without accents and players", () => {
    expect(names(filterEvents(list, { ...none, text: "trophee" }))).toEqual(["Trophée Adim"]);
    expect(names(filterEvents(list, { ...none, text: "magnus carl" }))).toEqual(["Trophée Adim"]);
  });
  it("combines strength, type and month", () => {
    expect(names(filterEvents(list, { ...none, minElo: 2400 }))).toEqual(["Trophée Adim", "TCEC Cup"]);
    expect(names(filterEvents(list, { ...none, kind: "engines", period: "2026-05" }))).toEqual(["TCEC Cup"]);
    expect(filterEvents(list, { ...none, kind: "knockout", period: "2026-07" })).toEqual([]);
  });
  it("sorts and leaves the original alone", () => {
    expect(names(sortEvents(list, "date", true))).toEqual(["Biel Open", "TCEC Cup", "Trophée Adim"]);
    expect(names(sortEvents(list, "games", true))[2]).toBe("Trophée Adim");
    expect(list[0]?.name).toBe("Trophée Adim");
  });
  it("shows empty months, and years for collections over a long time", () => {
    expect(periods(list).map((p) => [p.id, p.count])).toEqual([["2026-04", 1], ["2026-05", 1], ["2026-06", 0], ["2026-07", 1]]);
    expect(periods([event({ to: "1851-06-21" }), event({ to: "1956-10-17" })]).map((p) => p.id)).toEqual(["1851", "1956"]);
  });
});

describe("tables", () => {
  it("keeps unknown rounds visible", () => {
    const rounds = [round("Round 3", [], { number: 3 }), round("Round 1", [], { number: 1 }), round("Tiebreaks", [], { extra: true })];
    expect(columns(rounds, 4).map((c) => c.round?.name ?? null)).toEqual(["Round 1", null, "Round 3", null]);
  });
  it("collects all meetings of a pair from both sides, without tie-breaks", () => {
    const cells = crossCells([{}, {}] as never, [round("1", [game(1, 0, 1, "1-0")]), round("2", [game(2, 1, 0, "1/2-1/2")]), round("T", [game(3, 0, 1, "0-1")], { extra: true })]);
    expect(cells.get("0 1")?.map((s) => s.score)).toEqual(["1", "½"]);
    expect(cells.get("1 0")?.map((s) => [s.score, s.white])).toEqual([["0", false], ["½", true]]);
  });
  it("adds up knockout matches and puts the winner first", () => {
    const list = stages([
      round("Quarterfinals · Game 1", [game(1, 0, 1, "0-1"), game(2, 2, 3, "1/2-1/2")]),
      round("Quarterfinals · Game 2", [game(3, 1, 0, "1/2-1/2")]),
      round("Quarterfinals Armageddon", [game(4, 3, 2, "1-0")], { extra: true }),
      round("Finals · Game 1", [game(5, 1, 3, "*")]),
    ]);
    expect(list.map((s) => s.name)).toEqual(["Quarterfinals", "Finals"]);
    expect(list[0]?.duels.map((d) => [d.players, d.score])).toEqual([[[1, 0], [1.5, 0.5]], [[3, 2], [1.5, 0.5]]]);
    expect(list[0]?.duels[0]?.games.map((g) => [g.score, g.white])).toEqual([["1", false], ["½", true]]);
    expect(list[1]?.duels[0]?.score).toEqual([0, 0]);
  });
  it("recognises stages in round names", () => {
    expect(["Round of 16 · Game 2", "Semifinals", "Finals tiebreak", "Game 3", "Tiebreak 1 · Rapid 2"].map(stageName)).toEqual(["Round of 16", "Semifinals", "Finals", "", ""]);
  });
});

it("formats points, dates and file names", () => {
  expect([0, 0.5, 6.5, 7].map(points)).toEqual(["0", "½", "6½", "7"]);
  const format = { language: "en", date: (iso: string) => (iso ? `<${iso}>` : "") };
  expect(dateRange("2026-05-24", "2026-06-05", format, true)).toMatch(/May 24\s–\sJun 5/);
  expect(dateRange("1851", "1851", format)).toBe("<1851>");
  expect(dateRange("2024-10-06", "2024-11", format)).toBe("<2024-10-06> – <2024-11>");
  expect(dateRange("", "2024-11", format)).toBe("<2024-11>");
  expect(fileName("Trophée Adim 2026: Round 1/2")).toBe("trophee-adim-2026-round-1-2.pgn");
});
