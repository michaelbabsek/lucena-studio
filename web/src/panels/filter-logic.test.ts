import { describe, expect, it } from "vitest";
import type { Filter } from "@/lib/api";
import { translate } from "@/lib/i18n";
import type { Translate } from "./filter-names";
import { type Field, type View, changed, chipsOf, fieldsOf, foundSuggestions, localSuggestions, parseLimits, rangeChange, splitField, valueQuery, valueSuggestions, without } from "./filter-logic";
import { clean, fileName, filterWords, sameScope } from "./games-filters";

const t: Translate = (key, vars) => translate("en", key, vars);
const date = (iso: string) => iso;
const labels = (filter: Filter, view?: View) => chipsOf(filter, view, t, date).map((c) => c.label);
const headers = ["Round", "Title", "UTCTime", "WhiteClub"].map((value) => ({ value, games: 1 }));
const first = (text: string, view?: View, filter: Filter = {}) => {
  const { main, more, hidden } = fieldsOf(filter, view, true, headers);
  const [s] = localSuggestions({ text, filter, view, fields: [...main, ...more, ...hidden], t, date, year: 2026 });
  return s && { says: s.name ? `${s.name}: ${s.text}` : s.text, does: s.change ?? s.opens };
};

describe("chips", () => {
  it("are short, and say in the title what they mean", () => {
    expect(labels({ player: '"Tal, Mikhail"', opponent: "botvinnik", color: "white", result: "win", minElo: 2700, from: "2025", to: "2025", speeds: ["blitz", "rapid"], eco: "b90", event: '"Tata Steel"', tags: { Round: "4", Title: '"GM"' } })).toEqual(["Tal, Mikhail", "vs. botvinnik", "White", "W", "Elo ≥ 2700", "2025", "Blitz + Rapid", "B90", "Tata Steel", "Round 4", "GM"]);
    expect(chipsOf({ event: '"Tata Steel"' }, undefined, t, date)[0]?.title).toBe("Tournament: Tata Steel");
    expect(labels({ result: "1/2-1/2", maxElo: 2000 })).toEqual(["½–½", "Elo ≤ 2000"]);
    expect(labels({ player: '"a";"b"' })).toEqual(["a +1"]);
  });

  it("take only their own part away", () => {
    const filter: Filter = { player: "Tal", opponent: "x", result: "win", color: "black", minElo: 1, tags: { Round: "4", Title: "GM" } };
    expect(without(filter, "tag:Round", undefined).tags).toEqual({ Title: "GM" });
    expect(without({ tags: { Round: "4" } }, "tag:Round", undefined)).toEqual({});
    expect(without(filter, "player", undefined)).toEqual({ minElo: 1, tags: { Round: "4", Title: "GM" } });
    expect(without({ color: "white", result: "win" }, "color", "player")).toEqual({ result: "win" });
  });
});

describe("typed text", () => {
  it.each([
    ["B90", "ECO: B90", { eco: "B90" }],
    ["2700", "Elo: ≥ 2700", { minElo: 2700, maxElo: undefined }],
    ["2400-2600", "Elo: 2400–2600", { minElo: 2400, maxElo: 2600 }],
    ["2025", "Date: 2025", { from: "2025", to: "2025" }],
    ["2020-2024", "Date: 2020–2024", { from: "2020", to: "2024" }],
    ["2024-", "Date: ≥ 2024", { from: "2024", to: undefined }],
    ["2024-03", "Date: 2024-03", { from: "2024-03", to: "2024-03" }],
    ["blitz", "Time control: Blitz", { speeds: ["blitz"] }],
    ["40", "Moves: ≥ 40", { minMoves: 40, maxMoves: undefined }],
    ["1-0", "Result: White wins", { result: "1-0" }],
    ["gm", "Title: GM", { tags: { Title: '"GM"' } }],
    ["elo 1900", "Elo: ≥ 1900", { minElo: 1900, maxElo: undefined }],
    ["tourn", "Tournament", "event"],
    ["utc", "UTCTime", "tag:UTCTime"],
  ])("%s means %s", (text, says, does) => expect(first(text)).toEqual({ says, does }));

  it("knows won, lost and colours only for somebody", () => {
    expect(first("won")).toBeUndefined();
    expect(first("won", "player")?.does).toEqual({ result: "win" });
    expect(first("white")?.does).toEqual({ result: "1-0" });
    expect(first("white", undefined, { player: "Tal" })?.does).toEqual({ color: "white" });
  });

  it("finds the field in front of a value", () => {
    const fields: Field[] = ["event", "tag:Round"];
    expect(splitField("Round: 4", fields, t)).toMatchObject({ field: "tag:Round", rest: "4" });
    expect(splitField("roundabout", fields, t)).toBeUndefined();
    expect(splitField("round ", fields, t)).toBeUndefined();
  });

  it("puts names or tournaments first, whichever have more games", () => {
    const found = [{ field: "player" as const, values: [{ value: "Tatar, Al", games: 3 }] }, { field: "event" as const, values: [{ value: "Tata Steel 2025", games: 90 }] }];
    expect(foundSuggestions("tata", found, {}, (f) => f).map((s) => [s.name, s.text, s.change])).toEqual([
      ["event", "tata…", { event: "tata" }],
      ["event", "Tata Steel 2025", { event: '"Tata Steel 2025"' }],
      ["player", "tata…", { player: "tata" }],
      ["player", "Tatar, Al", { player: '"Tatar, Al"' }],
    ]);
  });

  it("takes a value that was typed in full exactly", () => {
    const values = [{ value: "14", games: 9 }, { value: "4", games: 2 }];
    expect(valueSuggestions("tag:Round", "4", values, {}).map((s) => s.change?.tags?.Round)).toEqual(['"4"', "4", '"14"']);
    expect(valueSuggestions("eco", "x", [{ value: "B90", games: 1 }], {}).map((s) => s.change)).toEqual([{ eco: "B90" }]);
  });
});

it("reads limits", () => {
  expect([">2400", "2400+", "<= 2600", "10-40", "x"].map(parseLimits)).toEqual([["2400", ""], ["2400", ""], ["", "2600"], ["10", "40"], ["x", "x"]]);
  expect(rangeChange("elo", "2600", "2400")).toEqual({ minElo: 2400, maxElo: 2600 });
  expect(rangeChange("date", "2024-03", "2024")).toEqual({ from: "2024-03", to: "2024" });
  expect(rangeChange("date", "soon", "")).toBeNull();
  expect(rangeChange("moves", "", "")).toEqual({ minMoves: undefined, maxMoves: undefined });
});

it("offers what makes sense from the side of the games", () => {
  const main = (filter: Filter, view?: View) => fieldsOf(filter, view, false, []).main.slice(0, 3);
  expect(main({})).toEqual(["player", "result", "elo"]);
  expect(main({ player: "Tal" })).toEqual(["player", "opponent", "color"]);
  expect(main({}, "player")).toEqual(["opponent", "color", "result"]);
  expect(fieldsOf({}, undefined, false, headers)).toMatchObject({ more: ["tag:Round", "tag:Title", "tag:WhiteClub"], hidden: ["tag:UTCTime"] });
  expect(changed({ player: "x" }, { opponent: "y" }, "player")).toEqual({ opponent: "y" });
});

it("asks for values without the field itself, from the right side", () => {
  expect(valueQuery("player", { player: "Tal", result: "win", eco: "B90" }, undefined)).toEqual({ field: "player", filter: { eco: "B90" } });
  expect(valueQuery("tag:Site", { tags: { Site: "x", Round: "1" } }, "player")).toEqual({ field: "Site", filter: { tags: { Round: "1" } } });
});

it("keeps the new parts in saved filters and file names", () => {
  const filter: Filter = { player: "Tal", opponent: "Keres", speeds: ["blitz", "classical"], tags: { Title: "GM", Round: "4" } };
  expect(clean(filter)).toEqual({ ...filter, speeds: ["classical", "blitz"] });
  expect(clean({ opponent: "Keres", speeds: [], tags: { Round: "" } })).toEqual({});
  expect(sameScope({ source: "a", filter: clean(filter) }, { source: "a", filter: clean({ ...filter, tags: { Round: "4", Title: "GM" }, speeds: ["classical", "blitz"] }) })).toBe(true);
  expect(fileName(...filterWords(clean(filter)))).toBe("tal-keres-classical-blitz-4-gm.pgn");
});
