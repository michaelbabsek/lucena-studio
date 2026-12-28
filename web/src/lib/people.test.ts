import { beforeEach, expect, it, vi } from "vitest";
import { api } from "./api";
import { type Person, connect, decode, disconnect, encode, people, pin, tidy } from "./people";

beforeEach(() => {
  vi.spyOn(api, "setting").mockResolvedValue(null);
  vi.spyOn(api, "saveSetting").mockResolvedValue(new Response());
});
const otb = { source: "broadcasts", name: "Berg, Anna" };
const account = { source: "online", name: "annab", collection: 3 };

it("connects names, keeps the pin and separates them again", async () => {
  await pin([otb], true);
  await connect([otb], [account]);
  expect(people.get().list).toMatchObject([{ who: [otb, account], pinned: true }]);
  await disconnect(otb);
  expect(people.get().list).toMatchObject([{ who: [account], pinned: true }]);
});

it("forgets old lookups, but no pinned or connected people", () => {
  const person = (i: number, more: Partial<Person> = {}): Person => ({ who: [{ source: "mine", name: `P${i}` }], pinned: false, seen: i, ...more });
  const list = [person(0, { pinned: true }), person(1, { who: [otb, account] }), ...Array.from({ length: 20 }, (_, i) => person(i + 2))];
  const kept = tidy(list);
  expect(kept).toHaveLength(14);
  expect(kept.map((p) => p.seen).slice(-3)).toEqual([10, 1, 0]);
});

it("reads only complete people from saved windows", () => {
  expect(decode(encode([otb]))).toEqual([otb]);
  for (const bad of [undefined, 3, "", "x", "[]", '[{"name":"A"}]']) expect(decode(bad)).toBeUndefined();
});
