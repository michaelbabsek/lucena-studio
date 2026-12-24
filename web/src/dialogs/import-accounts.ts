// Fetches the games of Lichess and Chess.com accounts and remembers how far each one is.
import { api, ApiError } from "@/lib/api";
import { text } from "@/lib/i18n";
import { OnlineError, type Service, accountGames } from "@/lib/online";
import { type ImportJob, refresh, state } from "@/lib/state";
import { createStore } from "@/lib/store";
import { addJobs, announce, describe, importPgn, jobOf, removeJobs, updateJob } from "./jobs";

export interface Account {
  service: Service;
  name: string;
  collection: number;
  /** Everything up to here is stored (Unix time in ms). */
  since: number;
}
interface Running {
  job: number;
  /** Day of the newest game so far. */
  day: string;
  abort: AbortController;
}
interface Accounts {
  list: Account[] | null;
  running: Record<string, Running>;
  /** Outcome of the last run per account, in words. */
  outcome: Record<string, { text: string; error: boolean }>;
}

export const SERVICES: Record<Service, string> = { lichess: "Lichess", chesscom: "Chess.com" };
export const keyOf = (service: Service, name: string) => `${service}:${name.toLowerCase()}`;
export const accounts = createStore<Accounts>({ list: null, running: {}, outcome: {} });

const DAY = 86_400_000;
/** Games count from their start on Lichess, so a long one can end after a later fetch. Duplicates are skipped anyway. */
const OVERLAP: Record<Service, number> = { lichess: 30 * DAY, chesscom: 2 * DAY };

export async function loadAccounts() {
  if (!accounts.get().list) accounts.set({ list: (await api.setting<Account[]>("accounts")) ?? [] });
}
async function store(change: (list: Account[]) => Account[]) {
  await loadAccounts();
  accounts.set((s) => ({ list: change(s.list ?? []) }));
  await api.saveSetting("accounts", accounts.get().list);
}
export const forget = (account: Account) => store((list) => list.filter((a) => a !== account));

/** First and last day of the games in a piece of PGN, as yyyy-mm-dd. */
export function daysOf(pgn: string): [string, string] | null {
  const days = Array.from(pgn.matchAll(/^\[(?:UTC)?Date "(\d{4})\.(\d\d)\.(\d\d)"\]/gm), (m) => `${m[1]}-${m[2]}-${m[3]}`).sort();
  return days.length ? [days[0] as string, days.at(-1) as string] : null;
}

async function targetFor(service: Service, name: string, known: Account | undefined): Promise<number> {
  const collections = await api.collections();
  if (known && collections.some((c) => c.id === known.collection)) return known.collection;
  const title = `${SERVICES[service]}: ${name}`;
  return collections.find((c) => c.name === title)?.id ?? (await api.createCollection(title)).id;
}

const waiting: Record<Service, Promise<unknown>> = { lichess: Promise.resolve(), chesscom: Promise.resolve() };

/** Fetches new games, or all of them with `everything`. Both services want one request at a time. */
export function fetchGames(service: Service, name: string, everything = false) {
  const key = keyOf(service, name);
  if (accounts.get().running[key]) return;
  const [job] = addJobs([`${SERVICES[service]}: ${name}`], 0) as [number];
  const abort = new AbortController();
  accounts.set((s) => ({ running: { ...s.running, [key]: { job, day: "", abort } }, outcome: { ...s.outcome, [key]: { text: "", error: false } } }));
  waiting[service] = waiting[service].then(() => run(service, name, everything, job, abort.signal)).finally(() => {
    accounts.set((s) => {
      const { [key]: _, ...running } = s.running;
      return { running };
    });
  });
}

async function run(service: Service, name: string, everything: boolean, job: number, signal: AbortSignal) {
  const key = keyOf(service, name);
  const started = Date.now();
  const sum: Pick<ImportJob, "imported" | "duplicates" | "failed" | "errors"> = { imported: 0, duplicates: 0, failed: 0, errors: [] };
  let collection = 0;
  const save = (since: number) => {
    const account = { service, name, collection, since };
    return store((list) => (list.some((a) => keyOf(a.service, a.name) === key) ? list.map((a) => (keyOf(a.service, a.name) === key ? account : a)) : [...list, account]));
  };
  const finish = (message: string, error: boolean) => {
    accounts.set((s) => ({ outcome: { ...s.outcome, [key]: { text: message, error } } }));
    updateJob(job, { done: true, progress: 1, message: error ? message : null });
    if (collection) refresh();
    if (state.get().dialog?.type !== "account" && (collection || error)) announce(job);
    if (!collection) removeJobs([job]);
  };
  try {
    signal.throwIfAborted();
    describe(job, { phase: "loading" });
    await loadAccounts();
    const known = accounts.get().list?.find((a) => keyOf(a.service, a.name) === key);
    const stillThere = known && (await api.collections()).some((c) => c.id === known.collection);
    const since = stillThere && !everything ? known.since - OVERLAP[service] : undefined;
    let begin = since;
    for await (const pgn of accountGames(service, name, since, signal)) {
      if (!pgn.trim()) continue;
      if (!collection) {
        collection = await targetFor(service, name, known);
        describe(job, { collection });
      }
      const before = sum.imported + sum.duplicates + sum.failed;
      const result = await importPgn(collection, false, pgn, (s) =>
        updateJob(job, { imported: sum.imported + s.imported, duplicates: sum.duplicates + s.duplicates, failed: sum.failed + s.failed }),
      );
      sum.imported += result.imported;
      sum.duplicates += result.duplicates;
      sum.failed += result.failed;
      sum.errors = [...sum.errors, ...result.errors.map((e) => ({ ...e, game: e.game + before }))].slice(0, 500);
      const days = daysOf(pgn);
      const newest = Date.parse(days?.[1] ?? "") || started;
      begin ??= Date.parse(days?.[0] ?? "") || started;
      updateJob(job, { ...sum, progress: Math.min(0.98, Math.max(0.02, (newest - begin) / (started - begin || 1))) });
      accounts.set((s) => (s.running[key] ? { running: { ...s.running, [key]: { ...s.running[key], day: days?.[1] ?? "" } } } : {}));
      // Games arrive oldest first, so an interrupted run continues from here.
      if (!known || newest > known.since) await save(newest);
      signal.throwIfAborted();
    }
    if (stillThere) collection = known.collection;
    if (collection) await save(started);
    finish(collection ? summary(sum) : text("dialogs.account.none"), false);
  } catch (e) {
    if (signal.aborted) finish(text(collection ? "dialogs.account.cancelledSome" : "dialogs.account.cancelled"), false);
    else finish(reason(e, service, name), true);
  }
}

function summary({ imported, failed }: { imported: number; failed: number }) {
  const parts = [imported === 0 ? text("dialogs.account.nothingNew") : imported === 1 ? text("dialogs.account.oneNew") : text("dialogs.account.new", { count: imported })];
  if (failed) parts.push(text("dialogs.account.unusable", { count: failed }));
  return parts.join(" ");
}

function reason(e: unknown, service: Service, name: string): string {
  const vars = { service: SERVICES[service], name };
  if (e instanceof OnlineError) return text(`dialogs.account.${e.code}`, vars);
  if (e instanceof ApiError) return text("common.failed", { reason: e.message });
  // A download that breaks off midway ends in a plain TypeError.
  return text("dialogs.account.offline", vars);
}

export const jobFor = (key: string) => {
  const running = accounts.get().running[key];
  return running && jobOf(running.job);
};
