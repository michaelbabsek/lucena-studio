// Players the user looks up. A person can have several names in several databases; only the user connects them.
import { api } from "./api";
import { createStore } from "./store";

/** Database with the fetched games of other people's accounts. They never count as the user's own games. */
export const ONLINE = "online";

/** One name in one database. */
export interface Member {
  source: string;
  name: string;
  /** Folder of the account in the database `online`: the same name can be somebody else on the other service. */
  collection?: number;
}
export type Who = readonly Member[];

export interface Person {
  who: Who;
  /** Name to show; the first member's name if missing. */
  label?: string;
  pinned: boolean;
  /** Unix time in ms, for "recently looked up". */
  seen: number;
}

/** Recent people that are not pinned; older ones are forgotten. Connected names are always kept. */
const RECENT = 12;
const SETTING = "people";
export const people = createStore<{ list: Person[]; loaded: boolean }>({ list: [], loaded: false });

const keyOf = (m: Member) => JSON.stringify([m.source, m.name.trim().toLowerCase(), m.collection ?? 0]);
export const sameMember = (a: Member, b: Member) => keyOf(a) === keyOf(b);
export const samePerson = (a: Who, b: Who) => a.some((x) => b.some((y) => sameMember(x, y)));
export const labelOf = (person: Pick<Person, "who" | "label">) => person.label ?? person.who[0]?.name ?? "";

let loading: Promise<void> | undefined;
export function loadPeople(): Promise<void> {
  return (loading ??= api.setting<Person[]>(SETTING).then(
    (saved) => people.set({ list: (Array.isArray(saved) ? saved : []).filter((p) => Array.isArray(p?.who) && p.who.length), loaded: true }),
    (e: unknown) => {
      loading = undefined;
      throw e;
    },
  ));
}

/** What stays: pinned and connected people, and the newest others. Newest first. */
export function tidy(list: Person[]): Person[] {
  const sorted = [...list].sort((a, b) => b.seen - a.seen);
  let recent = 0;
  return sorted.filter((p) => p.pinned || p.who.length > 1 || ++recent <= RECENT);
}

async function change(update: (list: Person[]) => Person[]) {
  await loadPeople();
  people.set((s) => ({ list: tidy(update(s.list)) }));
  await api.saveSetting(SETTING, people.get().list);
}

export const personOf = (who: Who, list = people.get().list) => list.find((p) => samePerson(p.who, who));
/** All names of the person that has one of these. */
export const allNames = (who: Who): Who => personOf(who)?.who ?? who;

const put = (list: Person[], who: Who, update: (p: Person) => Person): Person[] => {
  const known = personOf(who, list) ?? { who, pinned: false, seen: 0 };
  return [...list.filter((p) => p !== known), update(known)];
};

/** Notes that a player was looked up. */
export const remember = (who: Who) => change((list) => put(list, who, (p) => ({ ...p, seen: Date.now() })));
export const pin = (who: Who, pinned: boolean) => change((list) => put(list, who, (p) => ({ ...p, pinned, seen: p.seen || Date.now() })));
export const relabel = (who: Who, label: string | undefined) => change((list) => put(list, who, (p) => ({ ...p, label: label?.trim() || undefined })));
/** These names belong to one person from now on. */
export const connect = (who: Who, more: Who) =>
  change((list) => {
    const all = [who, more].flatMap((w) => personOf(w, list)?.who ?? w);
    const members = all.filter((m, i) => all.findIndex((x) => sameMember(x, m)) === i);
    const before = list.filter((p) => samePerson(p.who, members));
    const label = (personOf(who, list) ?? before[0])?.label;
    return [...list.filter((p) => !before.includes(p)), { who: members, label, pinned: before.some((p) => p.pinned), seen: Date.now() }];
  });
export const disconnect = (member: Member) =>
  change((list) => list.flatMap((p) => {
    const who = p.who.filter((m) => !sameMember(m, member));
    return who.length ? [who.length === p.who.length ? p : { ...p, who }] : [];
  }));
export const forgetPerson = (who: Who) => change((list) => list.filter((p) => !samePerson(p.who, who)));

/** Windows save plain values only, so people are kept as text in their options. */
export const encode = (who: Who) => JSON.stringify(who);
export function decode(value: unknown): Who | undefined {
  if (typeof value !== "string" || !value) return undefined;
  try {
    const who: unknown = JSON.parse(value);
    const good = (m: unknown): m is Member => !!m && typeof m === "object" && typeof (m as Member).source === "string" && typeof (m as Member).name === "string";
    return Array.isArray(who) && who.length && who.every(good) ? who : undefined;
  } catch {
    return undefined;
  }
}
