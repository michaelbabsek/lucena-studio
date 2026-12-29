// One round of the synchronisation: first everything that is new in the cloud, then the own changes. The rules for
// changes on several devices are in wasm/src/sync.rs, the table in supabase/migrations.

export interface Item {
  id: string;
  kind: string;
  data: unknown;
  deleted: boolean;
  changed: number;
  version?: number;
}
export interface Page {
  /** The newest version there is, and the last one of this page. */
  version: number;
  next: number;
  items: Item[];
}
export interface Remote {
  pull: (seen: number) => Promise<Page>;
  /** The version of the last item, or null if another device has written since `seen`. */
  push: (seen: number, items: Item[]) => Promise<number | null>;
}
/** What was different after a page. */
export interface Outcome {
  changed: boolean;
  games: number[];
  removed: number[];
  books: boolean;
  settings: string[];
  copies: number;
  unreadable: number;
}
export interface Local {
  seen: () => Promise<number>;
  changes: () => Promise<Item[]>;
  pushed: (ids: string[], last: number) => Promise<void>;
  apply: (page: { items: Item[]; next: number; last: boolean }) => Promise<Outcome>;
  /** Everything counts as new again. */
  reset: () => Promise<void>;
}

/** Another device can only be faster a few times in a row. */
const ATTEMPTS = 6;

export class BusyError extends Error {}

export async function synchronise(local: Local, remote: Remote, report: (outcome: Outcome) => Promise<void> | void, moved: (items: number) => void = () => {}): Promise<void> {
  let seen = await local.seen();
  const pull = async () => {
    for (let last = false; !last; ) {
      const page = await remote.pull(seen);
      if (page.version < seen) {
        // The cloud is older than what this device knows of it, for example because a backup was restored there.
        await local.reset();
        seen = 0;
        continue;
      }
      last = page.next >= page.version;
      const outcome = await local.apply({ items: page.items, next: page.next, last });
      seen = page.next;
      moved(page.items.length);
      await report(outcome);
    }
  };
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    await pull();
    for (;;) {
      const items = await local.changes();
      if (!items.length) return;
      const last = await remote.push(seen, items);
      if (last === null) break;
      await local.pushed(items.map((i) => i.id), last);
      seen = last;
      moved(items.length);
    }
  }
  throw new BusyError("other devices are writing all the time");
}
