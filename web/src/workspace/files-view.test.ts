import { describe, expect, it } from "vitest";
import type { Collection, Source } from "@/lib/api";
import { firstScope, homeOf } from "./files-view";

const collections = [
  { id: 1, name: "My games", sample: false },
  { id: 2, name: "Classics", sample: true },
] as Collection[];
const filters = [{ id: "a", name: "Najdorf", source: "broadcasts", filter: { eco: "B90" } }];

describe("the view that lists the chosen games", () => {
  it("is the user's own for own games, folders and saved filters", () => {
    expect(homeOf({ source: "mine", filter: {} }, collections, filters)).toBe("own");
    expect(homeOf({ source: "mine", filter: { collection: 1 } }, collections, filters)).toBe("own");
    expect(homeOf({ source: "broadcasts", filter: { eco: "B90" } }, collections, filters)).toBe("own");
  });
  it("is the public one for databases and the games that come with the program", () => {
    expect(homeOf({ source: "broadcasts", filter: {} }, collections, filters)).toBe("public");
    expect(homeOf({ source: "mine", filter: { collection: 2 } }, collections, filters)).toBe("public");
  });
  it("begins with the first database, or the games that come with the program", () => {
    expect(firstScope("own", collections, [])).toEqual({ source: "mine", filter: {} });
    expect(firstScope("public", collections, [{ id: "broadcasts", name: "Broadcasts", games: 3 }] as Source[])).toEqual({ source: "broadcasts", filter: {} });
    expect(firstScope("public", collections, [])).toEqual({ source: "mine", filter: { collection: 2 } });
    expect(firstScope("public", [], [])).toBeUndefined();
  });
});
