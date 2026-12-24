// What a filter means to the user: chips, typed dates, file names and the saved filters.
import { type Filter, api } from "@/lib/api";
import { fail } from "@/lib/actions";
import type { Key } from "@/lib/i18n";
import { me, useMe } from "@/lib/me";
import { state } from "@/lib/state";
import { createStore } from "@/lib/store";

export interface Scope {
  source: string;
  filter: Filter;
}
export interface SavedFilter extends Scope {
  id: string;
  name: string;
}

const NOBODY: readonly string[] = [];
/** Names of the user while the list shows own games: then games are seen from the user's side. */
export function useOwnGames(): readonly string[] {
  const mine = state.use((s) => s.selection.source === "mine");
  const names = useMe();
  return mine ? names : NOBODY;
}

/**
 * Without empty entries, so that equal filters look equal. The database itself is no filter to the user. `own` says
 * that the games are seen from the user's side.
 */
export function clean(filter: Filter, own = false): Filter {
  const out = Object.fromEntries(Object.entries(filter).filter(([, v]) => v !== undefined && v !== "" && v !== false)) as Filter;
  // "win" and "loss" and a colour only make sense for a player.
  if (!out.player && !own) {
    delete out.color;
    if (out.result === "win" || out.result === "loss") delete out.result;
    if (out.eloOf === "own" || out.eloOf === "opponent") delete out.eloOf;
  }
  // Among own games a limit for "both players" would also ask for the user's own rating, which nobody expects.
  if (own && out.eloOf !== "own") {
    if (out.minElo || out.maxElo) out.eloOf = "opponent";
    else delete out.eloOf;
  }
  return out;
}

export const setScope = (scope: Scope) => state.set({ selection: { source: scope.source, filter: clean(scope.filter, scope.source === "mine" && me.get().names.length > 0) } });
export const changeFilter = (change: Partial<Filter>) => {
  const { source, filter } = state.get().selection;
  setScope({ source, filter: { ...filter, ...change } });
};

/** Reads "2026", "2026-03", "2026-03-15", "15.3.2026" or "3/2026" as the server's date format. */
export function parseDate(text: string): string | null {
  const parts = text.trim().split(/[-./]/);
  if (parts[0]?.length !== 4) parts.reverse();
  const [year = "", month, day] = parts;
  if (parts.length > 3 || !/^\d{4}$/.test(year)) return null;
  for (const [part, max] of [[month, 12], [day, 31]] as const) {
    if (part !== undefined && !(/^\d{1,2}$/.test(part) && Number(part) >= 1 && Number(part) <= max)) return null;
  }
  if (day !== undefined && Number(day) > new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate()) return null;
  return [year, ...[month, day].filter((p) => p !== undefined).map((p) => p.padStart(2, "0"))].join("-");
}

export interface FilterChip {
  key: Key;
  vars: Record<string, string>;
  clears: (keyof Filter)[];
}

const RESULTS: Record<string, Key> = { "1-0": "games.whiteWins", "0-1": "games.blackWins", "1/2-1/2": "games.drawn", "*": "games.unfinished", win: "games.playerWins", loss: "games.playerLoses" };

const ELO = { any: "EloAny", own: "EloOwn", opponent: "EloOpponent" } as const;

/** One chip per idea: "Elo 2400–2600" is one, although the filter has two entries for it. */
export function chips(filter: Filter, date: (iso: string) => string, own = false): FilterChip[] {
  const out: FilterChip[] = [];
  const add = (key: Key, vars: Record<string, string>, ...clears: (keyof Filter)[]) => out.push({ key, vars, clears });
  const range = (name: "Elo" | "EloAny" | "EloOwn" | "EloOpponent" | "Date" | "Moves", from: string | undefined, to: string | undefined, ...clears: (keyof Filter)[]) => {
    if (from && to && from === to) add(`games.chip${name}`, { value: from }, ...clears);
    else if (from && to) add(`games.chip${name}`, { value: `${from}–${to}` }, ...clears);
    else if (from) add(`games.chip${name}From`, { value: from }, ...clears);
    else if (to) add(`games.chip${name}To`, { value: to }, ...clears);
  };
  const text = (n: number | undefined) => (n === undefined ? undefined : String(n));
  if (filter.player) add(filter.color === "white" ? "games.chipWhite" : filter.color === "black" ? "games.chipBlack" : "games.chipPlayer", { player: filter.player }, "player", "color");
  else if (own && filter.color) add(filter.color === "white" ? "games.withWhite" : "games.withBlack", {}, "color");
  const result = filter.result && RESULTS[filter.result];
  if (result) add(own && filter.result === "win" ? "games.won" : own && filter.result === "loss" ? "games.lost" : result, {}, "result");
  range(filter.eloOf ? ELO[filter.eloOf] : "Elo", text(filter.minElo), text(filter.maxElo), "minElo", "maxElo", "eloOf");
  range("Date", filter.from && date(filter.from), filter.to && date(filter.to), "from", "to");
  if (filter.eco) add("games.chipEco", { eco: filter.eco.toUpperCase() }, "eco");
  if (filter.event) add("games.chipEvent", { event: filter.event }, "event");
  range("Moves", text(filter.minMoves), text(filter.maxMoves), "minMoves", "maxMoves");
  if (filter.annotated) add("games.annotated", {}, "annotated");
  if (filter.fen) add("games.chipFen", {}, "fen");
  return out;
}

/** "broadcasts-2026-carlsen-wins.pgn": readable, and safe on every file system. */
export function fileName(...parts: (string | undefined)[]): string {
  const name = parts
    .flatMap((p) => (p ? [p] : []))
    .join(" ")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
  return `${name || "lucena"}.pgn`;
}

/** The part of a filter that is worth being in a file name. */
export const filterWords = (f: Filter) => [f.player, f.color, f.result === "win" || f.result === "loss" ? f.result : undefined, f.eco, f.event, f.from, f.to && f.to !== f.from ? f.to : undefined];

export const saved = createStore<{ filters: SavedFilter[]; loaded: boolean }>({ filters: [], loaded: false });

let loading: Promise<void> | undefined;
export const loadSaved = () =>
  (loading ??= api.setting<SavedFilter[]>("filters").then(
    (filters) => saved.set({ filters: Array.isArray(filters) ? filters : [], loaded: true }),
    (e: unknown) => {
      loading = undefined;
      fail(e);
    },
  ));

async function store(change: (filters: SavedFilter[]) => SavedFilter[]) {
  // Never write before reading: that would drop the filters of an earlier session.
  await loadSaved();
  const { filters: before, loaded } = saved.get();
  if (!loaded) return;
  const filters = change(before);
  saved.set({ filters });
  try {
    await api.saveSetting("filters", filters);
  } catch (e) {
    saved.set({ filters: before });
    fail(e);
  }
}

export const saveFilter = (name: string, scope: Scope) => store((all) => [...all.filter((f) => f.name !== name), { id: crypto.randomUUID(), name, ...scope }]);
export const renameFilter = (id: string, name: string) => store((all) => all.map((f) => (f.id === id ? { ...f, name } : f)));
export const deleteFilter = (id: string) => store((all) => all.filter((f) => f.id !== id));
