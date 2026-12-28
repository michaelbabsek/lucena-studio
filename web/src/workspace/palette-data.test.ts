import { expect, it } from "vitest";
import type { Person } from "@/lib/people";
import type { Found } from "@/panels/player-api";
import { type PersonHit, looksLikeName, looksLikePgn, meansOpening, mergePeople, readFen, surelyMeant } from "./palette-data";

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

const found = (name: string, games: number, elo: number | null = null, source = "broadcasts"): Found => ({ who: { source, name }, games, elo, last: "" });
const person = (name: string, more: Partial<Person> = {}): Person => ({ who: [{ source: "broadcasts", name }], pinned: false, seen: 1, ...more });
const names = (hits: PersonHit[]) => hits.map((h) => h.label);

it("puts known people first and keeps the order of the databases", () => {
  const known = [person("Carlson, B"), person("Carl, Z", { pinned: true }), person("Berg, Anna")];
  const hits = mergePeople("carl", known, [found("Carlsen, M", 300, 2882), found("Carlson, B", 7, 2100)]);
  expect(names(hits)).toEqual(["Carl, Z", "Carlson, B", "Carlsen, M"]);
  expect(hits[1]).toMatchObject({ games: 7, elo: 2100 });
  expect(hits[2]?.found).toBe(true);
});

it("shows connected names as one person, also by the second name", () => {
  const anna = person("Berg, Anna", { who: [{ source: "broadcasts", name: "Berg, Anna" }, { source: "online", name: "annab" }], label: "Anna" });
  const hits = mergePeople("annab", [anna], [found("annab", 40, 2300, "online")]);
  expect(hits).toMatchObject([{ label: "Anna", games: 40, who: anna.who }]);
});

it("drops finds of the last answer that no longer fit", () => {
  expect(mergePeople("carls", [], [found("Caruana, F", 200), found("Carlsen, M", 100)])).toHaveLength(1);
});

it("tells names from commands and openings", () => {
  expect(looksLikeName("carlsen", ["Show the tour"])).toBe(true);
  expect(looksLikeName("new", ["New game"])).toBe(false);
  expect(looksLikeName("e4 c5", [])).toBe(false);
  const lines = (name: string) => [{ eco: "B90", name, moves: "" }];
  const hit = (label: string, games: number): PersonHit => ({ who: [{ source: "broadcasts", name: label }], label, games, found: true });
  expect(meansOpening("najdorf", lines("Sicilian Defense: Najdorf Variation"), [hit("Najdorf, M", 4)])).toBe(true);
  expect(meansOpening("carlsen", lines("Bishop's Opening: Carlsen Attack"), [hit("Carlsen, M", 300)])).toBe(false);
  expect(meansOpening("carlsen", lines("Sicilian Defense"), [])).toBe(false);
});

it("waits for the other answers unless it is clear who is meant", () => {
  const hit = (label: string, games: number, isFound = true): PersonHit => ({ who: [{ source: "broadcasts", name: label }], label, games, found: isFound });
  expect(surelyMeant("carlsen", [hit("Carlsen, Magnus", 157)])).toBe(true);
  expect(surelyMeant("naj", [hit("Najdorf, Jo", 157)])).toBe(false);
  expect(surelyMeant("najdorf", [hit("Najdorf, Jo", 3)])).toBe(false);
  expect(surelyMeant("berg", [hit("Berg, Anna", 1, false)])).toBe(true);
  expect(surelyMeant("berg", [])).toBe(false);
});
