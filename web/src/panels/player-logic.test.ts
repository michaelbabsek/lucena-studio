import { describe, expect, it } from "vitest";
import { decode, encode } from "@/lib/people";
import { hitsOf, migrate, playerOf, whoOf } from "./player-logic";

const jane = encode([{ source: "mine", name: "Doe, Jane" }]);

describe("windows saved by older versions", () => {
  it("show the moves of the same player", () => {
    expect(migrate({ source: "mine", options: { player: "Doe, Jane", tab: "profile", months: 0 } })).toEqual({ who: jane });
    // The colour was the one of the user.
    expect(migrate({ options: { player: "Doe, Jane", tab: "prepare", side: "white", rival: "Roe, Max", months: 12 } })).toEqual({ who: encode([{ source: "broadcasts", name: "Doe, Jane" }]), side: "black" });
  });
  it("keep what the common filter knows", () => {
    const options = migrate({ options: { who: jane, tab: "statistics", side: "black", speeds: "blitz,rapid,other", months: 12, minElo: "2200", maxElo: -1, rival: "x", "games.side": "white" } });
    expect(options).toEqual({ who: jane, side: "black", filter: JSON.stringify({ speeds: ["rapid", "blitz"], minElo: 2200, eloOf: "opponent" }) });
    expect(migrate({ options: { who: jane, speeds: "", minElo: true } })).toEqual({ who: jane });
  });
  it("start with the search if nobody was chosen", () => {
    expect(migrate({ source: "mine", options: { player: "", rival: "" } })).toEqual({});
    expect(migrate({})).toEqual({});
    expect(migrate({ options: { who: "broken", speeds: "blitz" } })).toEqual({});
  });
  it("leave new windows as they are", () => {
    const options = { who: jane, side: "white", filter: '{"eco":"B9"}', explorerHeld: "[]", speeds: "blitz" };
    const { speeds: _, ...now } = options;
    expect(migrate({ options })).toEqual(now);
  });
});

it("knows whom a window is about", () => {
  expect(whoOf({ kind: "games", options: { who: jane } })).toEqual(decode(jane));
  expect(whoOf({ kind: "players", source: "mine", options: { player: "Doe, Jane" } })).toEqual(decode(jane));
  for (const kind of ["games", "players", "board"] as const) expect(whoOf({ kind })).toBeUndefined();
});

it("shows connected names as one player", () => {
  const [a, b] = [{ source: "broadcasts", name: "Doe, Jane" }, { source: "online", name: "jane", collection: 2 }];
  const list = [{ who: [a, b], pinned: false, seen: 1 }];
  expect(playerOf({ kind: "games", options: { who: encode([b]) } }, list)).toEqual({ who: [a, b], name: "Doe, Jane" });
  const hits = hitsOf([{ who: a, games: 5, elo: 2400, last: "2024" }, { who: { source: "mine", name: "Doe, Jane" }, games: 1, elo: null, last: "2020" }, { who: b, games: 7, elo: 2500, last: "2025" }], list);
  expect(hits.map((h) => [h.name, h.games, h.elo, h.last])).toEqual([["Doe, Jane", 12, 2500, "2025"], ["Doe, Jane", 1, null, "2020"]]);
});
