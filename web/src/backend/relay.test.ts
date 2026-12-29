import { expect, it, vi } from "vitest";
import type { Ask, Say } from "./messages";
import { type Between, Queue, Relay } from "./relay";

/** Several tabs that hear each other, as over a channel of the browser. */
function tabs() {
  const all = new Map<string, Relay>();
  const heard: Record<string, Say[]> = {};
  const work: [owner: string, from: string, ask: Ask][] = [];
  const open = (name: string) => {
    heard[name] = [];
    const relay = new Relay(name, (m: Between) => [...all].forEach(([other, r]) => other !== name && r.hear(m)), (say) => heard[name]?.push(say));
    all.set(name, relay);
    relay.hello();
    return relay;
  };
  const own = (name: string) => all.get(name)?.own((from, ask) => work.push([name, from, ask]));
  return { open, own, heard, work, close: (name: string) => all.delete(name) };
}
const get = (id: number, method = "GET"): Ask => ({ type: "request", id, method, path: "/games" });
const body = new Uint8Array();

it("hands questions to the tab with the storage, also those from before there was one", () => {
  const { open, own, heard, work } = tabs();
  const [a, b] = [open("a"), open("b")];
  a.ask(get(1));
  b.ask(get(1));
  expect(work).toEqual([]);
  own("a");
  expect(work.map(([owner, from]) => `${owner} ${from}`).sort()).toEqual(["a a", "a b"]);
  a.say("b", { type: "response", id: 1, status: 200, kind: "", body });
  expect([heard.a, heard.b]).toMatchObject([[], [{ id: 1, status: 200 }]]);
  // A tab that comes later finds it.
  open("c").ask(get(5));
  expect(work.at(-1)).toMatchObject(["a", "c", { id: 5 }]);
  a.all({ type: "reload" });
  expect([heard.a?.at(-1), heard.c?.at(-1)]).toEqual([{ type: "reload" }, { type: "reload" }]);
});

it("goes on when the tab with the storage is closed, but repeats no change", () => {
  const { open, own, heard, work, close } = tabs();
  open("a");
  own("a");
  const b = open("b");
  b.ask(get(1));
  b.ask(get(2, "PUT"));
  b.ask({ type: "connect", id: 3, path: "/report/session" });
  b.ask(get(4));
  b.ask({ type: "cancel", id: 4 });
  close("a");
  work.length = 0;
  own("b");
  expect(work).toMatchObject([["b", "b", { id: 1 }]]);
  expect(heard.b).toMatchObject([{ type: "response", id: 2, status: 503 }, { type: "closed", id: 3 }]);
});

it("leaves out what was taken back before its turn", async () => {
  const queue = new Queue();
  const done: string[] = [];
  for (const key of ["a", "b", "c"]) queue.add(key, () => done.push(key));
  queue.drop("b");
  await vi.waitFor(() => expect(done).toEqual(["a", "c"]));
});
