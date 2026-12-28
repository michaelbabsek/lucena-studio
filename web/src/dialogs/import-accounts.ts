// Fetches the games of Lichess and Chess.com accounts and remembers how far each one is.
import { api, ApiError, type Target } from "@/lib/api";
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
  /** Somebody else's account, in the database `online`. Missing for the user's own. */
  source?: "online";
  /** Games before this were not asked for (Unix time in ms); missing if everything was. */
  from?: number;
}
export const targetOf = (account: Account): Target => account.source ?? "mine";
/** How a run ended. Cancelled and failed runs can have stored games all the same. */
export interface Fetched {
  /** Missing if nothing was stored. */
  account?: Account;
  /** The same account as it was known before, if its folder was gone and it has another one now. */
  before?: Account;
  clean: boolean;
}
export interface FetchOptions {
  /** Also the games that should be there already. */
  everything?: boolean;
  target?: Target;
  /** Only games from here on (Unix time in ms). */
  from?: number;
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
/** The same account can be the user's own and somebody to look up, with separate games. */
export const keyOf = (service: Service, name: string, target: Target = "mine") => `${target === "mine" ? "" : `${target}:`}${service}:${name.toLowerCase()}`;
export const keyOfAccount = (a: Account) => keyOf(a.service, a.name, targetOf(a));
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
export const forget = (account: Account) => store((list) => list.filter((a) => keyOfAccount(a) !== keyOfAccount(account)));

/** First and last day of the games in a piece of PGN, as yyyy-mm-dd. */
export function daysOf(pgn: string): [string, string] | null {
  const days = Array.from(pgn.matchAll(/^\[(?:UTC)?Date "(\d{4})\.(\d\d)\.(\d\d)"\]/gm), (m) => `${m[1]}-${m[2]}-${m[3]}`).sort();
  return days.length ? [days[0] as string, days.at(-1) as string] : null;
}

/** The name as the service writes it, whatever capitals were typed. */
export const spelled = (pgn: string, name: string) => new RegExp(`^\\[(?:White|Black) "(${name})"\\]`, "im").exec(pgn)?.[1] ?? name;

const titleOf = (service: Service, name: string) => `${SERVICES[service]}: ${name}`;
async function folderOf(account: Account | undefined): Promise<number | undefined> {
  if (!account) return undefined;
  const folder = (await api.collections(targetOf(account))).find((c) => c.id === account.collection);
  // The user may rename their own folders. In a new `online` database the number can belong to somebody else.
  const same = folder && (!account.source || folder.name.toLowerCase() === titleOf(account.service, account.name).toLowerCase());
  return same ? folder.id : undefined;
}
async function newFolder(service: Service, name: string, target: Target): Promise<number> {
  const title = titleOf(service, name);
  const known = (await api.collections(target)).find((c) => c.name.toLowerCase() === title.toLowerCase());
  return known?.id ?? (await api.createCollection(title, undefined, target)).id;
}

const waiting: Record<Service, Promise<unknown>> = { lichess: Promise.resolve(), chesscom: Promise.resolve() };
const runs = new Map<string, Promise<Fetched>>();

/** Fetches new games, or all of them with `everything`. Both services want one request at a time. */
export function fetchGames(service: Service, name: string, options: FetchOptions = {}): Promise<Fetched> {
  const key = keyOf(service, name, options.target);
  const known = runs.get(key);
  if (known) return known;
  const [job] = addJobs([titleOf(service, name)], 0) as [number];
  const abort = new AbortController();
  accounts.set((s) => ({ running: { ...s.running, [key]: { job, day: "", abort } }, outcome: { ...s.outcome, [key]: { text: "", error: false } } }));
  const result = waiting[service].then(() => run(service, name, options, job, abort.signal)).finally(() => {
    runs.delete(key);
    accounts.set((s) => {
      const { [key]: _, ...running } = s.running;
      return { running };
    });
  });
  runs.set(key, result);
  waiting[service] = result.catch(() => undefined);
  return result;
}

async function run(service: Service, typed: string, { everything, target = "mine", from }: FetchOptions, job: number, signal: AbortSignal): Promise<Fetched> {
  const key = keyOf(service, typed, target);
  const started = Date.now();
  const sum: Pick<ImportJob, "imported" | "duplicates" | "failed" | "errors"> = { imported: 0, duplicates: 0, failed: 0, errors: [] };
  let name = typed;
  let collection = 0;
  let known: Account | undefined;
  /** What is stored already reaches as far back as wanted. */
  let covered = false;
  const save = (since: number) => {
    const start = covered ? known?.from : from;
    const account: Account = { service, name, collection, since, ...(target === "online" && { source: target }), ...(start !== undefined && { from: start }) };
    return store((list) => (list.some((a) => keyOfAccount(a) === key) ? list.map((a) => (keyOfAccount(a) === key ? account : a)) : [...list, account]));
  };
  const finish = (message: string, error: boolean, clean = !error): Fetched => {
    accounts.set((s) => ({ outcome: { ...s.outcome, [key]: { text: message, error } } }));
    updateJob(job, { done: true, progress: 1, message: error ? message : null });
    if (collection) refresh();
    // Who looks up somebody else reads the outcome in the window of the player.
    if (target === "mine" && state.get().dialog?.type !== "account" && (collection || error)) announce(job);
    if (!collection || target === "online") removeJobs([job]);
    const account = collection ? accounts.get().list?.find((a) => keyOfAccount(a) === key) : undefined;
    return { account, before: account && known && known.collection !== account.collection ? known : undefined, clean };
  };
  try {
    signal.throwIfAborted();
    describe(job, { phase: "loading" });
    await loadAccounts();
    known = accounts.get().list?.find((a) => keyOfAccount(a) === key);
    name = known?.name ?? typed;
    const folder = await folderOf(known);
    covered = !!folder && (known?.from === undefined || (from !== undefined && from >= known.from));
    const since = known && covered && !everything ? Math.max(known.since - OVERLAP[service], known.from ?? 0) : from;
    let begin = since;
    for await (const pgn of accountGames(service, name, since, signal)) {
      if (!pgn.trim()) continue;
      if (!collection) {
        if (!known && target === "online") name = spelled(pgn, typed);
        collection = folder ?? (await newFolder(service, name, target));
        describe(job, { collection });
      }
      const before = sum.imported + sum.duplicates + sum.failed;
      const count = (s: Pick<ImportJob, "imported" | "duplicates" | "failed">) =>
        updateJob(job, { imported: sum.imported + s.imported, duplicates: sum.duplicates + s.duplicates, failed: sum.failed + s.failed });
      const result = await importPgn(collection, false, pgn, count, target);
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
      if (!known || !folder || newest > known.since) await save(newest);
      signal.throwIfAborted();
    }
    if (folder) collection = folder;
    if (collection) {
      await save(started);
      return finish(summary(sum), false);
    }
    return finish(from === undefined ? text("dialogs.account.none") : text("playerOnline.none", { name, service: SERVICES[service] }), false, false);
  } catch (e) {
    if (signal.aborted) return finish(text(collection ? "dialogs.account.cancelledSome" : "dialogs.account.cancelled"), false, false);
    return finish(reason(e, service, name), true);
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
