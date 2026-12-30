// One round of the synchronisation: first everything that is new in the cloud, then the own changes. The rules for
// changes on several devices are in wasm/src/sync.rs, the table in supabase/migrations.

export interface Item {
  id: string;
  kind: string;
  data: unknown;
  /** The moves and headers of a game, packed in wasm/src/sync/packed.rs. */
  body?: string | null;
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
  /**
   * The version of the last item that was stored, or null if another device has written since `seen`. In a full account
   * the items from the first one that does not fit are left out.
   */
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
  /** With `gone` only what was deleted. */
  changes: (gone: boolean) => Promise<Item[]>;
  /** `refused` are those of the batch that were not stored. */
  pushed: (ids: string[], last: number, refused: string[]) => Promise<void>;
  apply: (page: { items: Item[]; next: number; last: boolean }) => Promise<Outcome>;
  /** Everything counts as new again. */
  reset: () => Promise<void>;
}

/** Another device can only be faster a few times in a row. */
const ATTEMPTS = 6;

export class BusyError extends Error {}
/** The account has no room for the rest. It waits on this device. */
export class FullError extends Error {}

/** `full` says that nothing fitted a moment ago: then the rest is only sent if something was deleted before. */
export async function synchronise(local: Local, remote: Remote, report: (outcome: Outcome) => Promise<void> | void, moved: (items: number) => void = () => {}, full = false): Promise<void> {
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
  // Once the account is full, deletions go first to make room, and then the rest gets one more try.
  let freeing = full;
  let freed = false;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    await pull();
    for (;;) {
      const items = await local.changes(freeing);
      if (!items.length) {
        if (!freeing) return;
        if (!freed && (await local.changes(false)).length) throw new FullError("the account is full");
        freeing = false;
        full = true;
        continue;
      }
      const last = await remote.push(seen, items);
      if (last === null) break;
      const ids = items.map((i) => i.id);
      const stored = last - seen;
      await local.pushed(ids.slice(0, stored), last, ids.slice(stored));
      seen = last;
      moved(stored);
      if (stored < items.length) {
        if (full) throw new FullError("the account is full");
        full = freeing = true;
      } else if (freeing) freed = true;
    }
  }
  throw new BusyError("other devices are writing all the time");
}
