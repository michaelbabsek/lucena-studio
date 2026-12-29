import { expect, it } from "vitest";
import { type Item, type Local, type Outcome, type Page, type Remote, synchronise } from "./sync";

const item = (id: string): Item => ({ id, kind: "game", data: { pgn: id }, deleted: false, changed: 1 });

/** The table in the cloud, with pages of two items. */
class Table implements Remote {
  items: Item[] = [];
  version = 0;
  pushes = 0;
  /** Something that happens right before a push arrives. */
  before?: () => void;
  async pull(seen: number): Promise<Page> {
    const items = this.items.filter((i) => (i.version ?? 0) > seen).slice(0, 2);
    return { version: this.version, next: items.at(-1)?.version ?? seen, items };
  }
  async push(seen: number, items: Item[]) {
    this.pushes++;
    this.before?.();
    this.before = undefined;
    return seen === this.version ? this.add(...items) : null;
  }
  add(...items: Item[]) {
    for (const i of items) this.items.push({ ...i, version: ++this.version });
    return this.version;
  }
}

class Device implements Local {
  known = new Set<string>();
  waiting: Item[] = [];
  at = 0;
  lasts: boolean[] = [];
  resets = 0;
  seen = async () => this.at;
  changes = async () => this.waiting.slice(0, 3);
  pushed = async (ids: string[], last: number) => {
    this.waiting = this.waiting.filter((i) => !ids.includes(i.id));
    this.at = last;
  };
  apply = async ({ items, next, last }: { items: Item[]; next: number; last: boolean }): Promise<Outcome> => {
    for (const i of items) this.known.add(i.id);
    this.at = next;
    this.lasts.push(last);
    return { changed: items.length > 0, games: [], removed: [], books: false, settings: [], copies: 0, unreadable: 0 };
  };
  reset = async () => {
    this.at = 0;
    this.resets++;
  };
}

it("reads all pages before it writes in batches", async () => {
  const [table, device] = [new Table(), new Device()];
  table.add(...["a", "b", "c", "d", "e"].map(item));
  device.waiting = ["1", "2", "3", "4"].map(item);
  let moved = 0;
  const changes: boolean[] = [];
  await synchronise(device, table, (o) => void changes.push(o.changed), (n) => (moved += n));
  expect([...device.known]).toEqual(["a", "b", "c", "d", "e"]);
  expect(device.lasts).toEqual([false, false, true]);
  expect(table.items.slice(5).map((i) => i.id)).toEqual(["1", "2", "3", "4"]);
  expect([table.pushes, device.at, moved, changes.length]).toEqual([2, 9, 9, 3]);
  await synchronise(device, table, () => {});
  expect([table.pushes, device.at]).toEqual([2, 9]);
});

it("reads again when another device was faster", async () => {
  const [table, device] = [new Table(), new Device()];
  device.waiting = [item("mine")];
  table.before = () => void table.add(item("theirs"));
  await synchronise(device, table, () => {});
  expect([...device.known]).toEqual(["theirs"]);
  expect(table.items.map((i) => i.id)).toEqual(["theirs", "mine"]);
});

it("gives up when the others never stop", async () => {
  const [table, device] = [new Table(), new Device()];
  device.waiting = [item("mine")];
  const push = table.push.bind(table);
  table.push = (seen, items) => {
    table.add(item(`other ${table.version}`));
    return push(seen, items);
  };
  await expect(synchronise(device, table, () => {})).rejects.toThrow("all the time");
  expect(device.waiting).toHaveLength(1);
});

it("starts over when the cloud was set back", async () => {
  const [table, device] = [new Table(), new Device()];
  table.add(item("old"));
  device.at = 7;
  await synchronise(device, table, () => {});
  expect(device.resets).toBe(1);
  expect([...device.known]).toEqual(["old"]);
});
