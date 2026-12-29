// What a filter means to the user: typed dates, file names and the saved filters.
import { type Filter, api } from "@/lib/api";
import { fail } from "@/lib/actions";
import { state } from "@/lib/state";
import { createStore } from "@/lib/store";
import { SPEEDS } from "./filter-names";

export interface Scope {
  source: string;
  filter: Filter;
}
export interface SavedFilter extends Scope {
  id: string;
  name: string;
}

export const sameScope = (a: Scope, b: Scope) => a.source === b.source && JSON.stringify(Object.entries(a.filter).sort()) === JSON.stringify(Object.entries(b.filter).sort());

/**
 * Without empty entries, so that equal filters look equal. The database itself is no filter to the user. `own` says
 * that the games are seen from the side of the player the window is about.
 */
export function clean(filter: Filter, own = false): Filter {
  const out = Object.fromEntries(Object.entries(filter).filter(([, v]) => v !== undefined && v !== "" && v !== false)) as Filter;
  // Always in the same order, so that equal choices are the same filter.
  const speeds = SPEEDS.filter((s) => out.speeds?.includes(s));
  if (speeds.length) out.speeds = speeds;
  else delete out.speeds;
  const tags = Object.entries(out.tags ?? {}).filter(([, v]) => v).sort(([a], [b]) => (a < b ? -1 : 1));
  if (tags.length) out.tags = Object.fromEntries(tags);
  else delete out.tags;
  // "win" and "loss" and a colour only make sense for a player.
  if (!out.player && !own) {
    delete out.color;
    delete out.opponent;
    if (out.result === "win" || out.result === "loss") delete out.result;
    if (out.eloOf === "own" || out.eloOf === "opponent") delete out.eloOf;
  }
  // Among the games of one player a limit for "both players" would also ask for the player's own rating, which nobody expects.
  if (own && out.eloOf !== "own") {
    if (out.minElo || out.maxElo) out.eloOf = "opponent";
    else delete out.eloOf;
  }
  return out;
}

export const setScope = (scope: Scope) => state.set({ selection: { source: scope.source, filter: clean(scope.filter) } });
export const changeFilter = (change: Partial<Filter>) => {
  const { source, filter } = state.get().selection;
  setScope({ source, filter: { ...filter, ...change } });
};

/** Reads "2026", "2026-03", "2026-03-15", "15.3.2026" or "3/2026" as the backend's date format. */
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
export const filterWords = (f: Filter) => [f.player, f.opponent, f.color, f.result === "win" || f.result === "loss" ? f.result : undefined, f.eco, f.event, f.from, f.to && f.to !== f.from ? f.to : undefined, ...(f.speeds ?? []), ...Object.values(f.tags ?? {})];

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
