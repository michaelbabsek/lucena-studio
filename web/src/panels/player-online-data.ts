// Looking up somebody's accounts on Lichess and Chess.com. It runs here, outside of the window, so that it goes on when
// the window shows somebody else. Only the user says which accounts belong to one person.
import { type Account, type Fetched, accounts, fetchGames, forget, keyOf } from "@/dialogs/import-accounts";
import { api } from "@/lib/api";
import { text } from "@/lib/i18n";
import type { Service } from "@/lib/online";
import { type Member, ONLINE, type Who, allNames, connect, disconnect, loadPeople, personOf, samePerson } from "@/lib/people";
import { notify, refresh } from "@/lib/state";
import { createStore } from "@/lib/store";

export interface Lookup {
  id: number;
  /** The person who gets the accounts; a new one if missing. */
  who?: Who;
  name: string;
  services: Service[];
  running: boolean;
  /** The person with the new games, as far as there are any. */
  found?: Who;
  /** Everything went well, so there is nothing to read here and the window can go on to the player. */
  clean?: boolean;
}
export const lookups = createStore<{ list: Lookup[] }>({ list: [] });

export const memberOf = (a: Account): Member => ({ source: ONLINE, name: a.name, collection: a.collection });
export const keyOnline = (service: Service, name: string) => keyOf(service, name, ONLINE);

/** The lookup that a window with this person shows. */
export const lookupOf = (list: Lookup[], who: Who | undefined) => list.findLast((l) => (who && l.who ? samePerson(l.who, who) : !who && !l.who));

const change = (id: number, update: Partial<Lookup>) => lookups.set((s) => ({ list: s.list.map((l) => (l.id === id ? { ...l, ...update } : l)) }));
export const dismiss = (id: number) => lookups.set((s) => ({ list: s.list.filter((l) => l.id !== id) }));

const watched = new Map<number, number>();
/** A window that shows the lookup reports its end itself. */
export function watch(id: number): () => void {
  watched.set(id, (watched.get(id) ?? 0) + 1);
  return () => {
    const left = (watched.get(id) ?? 1) - 1;
    if (left) watched.set(id, left);
    else watched.delete(id);
  };
}

/** Start of the period in Unix ms; nothing for all games. */
export function startOf(months: number, now = new Date()): number | undefined {
  if (!months) return undefined;
  const day = new Date(now);
  day.setMonth(day.getMonth() - months);
  return day.getTime();
}

/** An account whose folder was made anew keeps its person. */
async function moved({ account, before }: Fetched) {
  if (!account || !before) return;
  if (personOf([memberOf(before)])) await connect([memberOf(before)], [memberOf(account)]);
  await disconnect(memberOf(before));
}

async function join(who: Who | undefined, found: Member[]): Promise<Who> {
  const base = who ?? found.slice(0, 1);
  for (const member of found) {
    const other = personOf([member]);
    // Connecting would otherwise make one person out of two.
    if (other && !samePerson(other.who, allNames(base))) await disconnect(member);
  }
  await connect(base, found);
  return allNames(base);
}

let lastId = 0;
export async function lookUp(name: string, services: Service[], months: number, who?: Who): Promise<void> {
  const id = ++lastId;
  lookups.set((s) => {
    const old = lookupOf(s.list, who);
    return { list: [...s.list.filter((l) => l !== old), { id, who, name, services, running: true }] };
  });
  const results = await Promise.all(services.map((service) => fetchGames(service, name, { target: ONLINE, from: startOf(months) })));
  let found: Who | undefined;
  let problem = "";
  try {
    await loadPeople();
    for (const result of results) await moved(result);
    const members = results.flatMap((r) => (r.account ? [memberOf(r.account)] : []));
    if (members.length) found = await join(who, members);
  } catch (e) {
    problem = text("common.failed", { reason: e instanceof Error ? e.message : String(e) });
  }
  const clean = !problem && results.every((r) => r.clean);
  change(id, { running: false, found, clean });
  if (problem) notify(problem, true);
  if (watched.has(id)) return;
  if (clean) {
    dismiss(id);
    notify(text("playerOnline.ready", { name }));
  } else if (!problem) {
    const outcome = services.map((s) => accounts.get().outcome[keyOnline(s, name)]).find((o) => o?.error);
    if (outcome) notify(outcome.text, true);
  }
}

export const cancel = (services: Service[], name: string) => services.forEach((s) => accounts.get().running[keyOnline(s, name)]?.abort.abort());

/** Fetches what is new, for the same period as before. */
export async function updateAccount(account: Account) {
  await moved(await fetchGames(account.service, account.name, { target: ONLINE, from: account.from }));
}

/** Deletes the games as well. Everything can be fetched again. */
export async function removeAccount(account: Account) {
  const folders = await api.collections(ONLINE);
  if (folders.some((f) => f.id === account.collection)) await api.deleteCollection(account.collection, ONLINE);
  await forget(account);
  await disconnect(memberOf(account));
  refresh();
}
