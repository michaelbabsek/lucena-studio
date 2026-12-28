// Loads what the explorer shows: statistics of several databases at once, the opening name and the end of the database.
import { useEffect, useState } from "react";
import { type Explorer, type Filter, api } from "@/lib/api";
import { changes, useRemote } from "@/lib/data";
import { knownMasters, masters } from "@/lib/online";
import { state } from "@/lib/state";
import { createStore } from "@/lib/store";
import type { PanelParams } from "./types";

export const MINE = "mine";
export const MASTERS = "masters";

/** Positions go to Lichess only after the user chose "Masters live" or confirmed it in this session. */
export const live = createStore({ allowed: false });

export type ExplorerFilter = Pick<Filter, "collection" | "player" | "color" | "minElo" | "from">;
export type Options = NonNullable<PanelParams["options"]>;
const FIELDS = ["collection", "player", "color", "minElo", "from"] as const;

/** Every database has its own filter, stored as "<source>.<field>": "Elo from 2500" for masters says nothing about own games. */
export function filterOf(options: Options, source: string): ExplorerFilter {
  if (source === MASTERS) return {};
  return Object.fromEntries(FIELDS.map((f) => [f, options[`${source}.${f}`]]).filter(([, v]) => v !== undefined));
}

export function withFilter(options: Options, source: string, change: ExplorerFilter): Options {
  const kept = Object.entries(options).filter(([k]) => !FIELDS.some((f) => k === `${source}.${f}`));
  const next = Object.entries({ ...filterOf(options, source), ...change }).filter(([, v]) => v !== undefined && v !== "");
  return Object.fromEntries([...kept, ...next.map(([f, v]) => [`${source}.${f}`, v])]);
}

export interface Loaded {
  fen: string;
  data?: Explorer;
  error?: Error;
}
export interface Statistics extends Partial<Loaded> {
  loading: boolean;
}

const load = (source: string, fen: string, filter: Filter, signal: AbortSignal) =>
  source === MASTERS ? masters(fen, signal) : api.explorer(source, fen, filter, signal);

/** Statistics per database. Older results stay available, marked as loading, until the new ones are there. */
export function useStatistics(sources: string[], fen: string, options: Options) {
  const revision = state.use((s) => s.revision);
  const [results, setResults] = useState<Record<string, Loaded & { key: string }>>({});
  const [round, setRound] = useState(0);
  const keyOf = (source: string) => `${source} ${JSON.stringify(filterOf(options, source))} ${changes(source) ? revision : ""} ${fen}`;

  useEffect(() => {
    const abort = new AbortController();
    const timers = sources.map((source) => {
      const key = keyOf(source);
      if (results[source]?.key === key && results[source].data) return undefined;
      const finish = (result: Pick<Loaded, "data" | "error">) => {
        if (!abort.signal.aborted) setResults((r) => ({ ...r, [source]: { key, fen, ...result } }));
      };
      // Stepping quickly through a game must not ask for every position on the way.
      const delay = source === MASTERS && !knownMasters(fen) ? 350 : 30;
      return setTimeout(() => {
        load(source, fen, filterOf(options, source), abort.signal).then(
          (data) => finish({ data }),
          (e: unknown) => finish({ error: e instanceof Error ? e : new Error(String(e)) }),
        );
      }, delay);
    });
    return () => {
      abort.abort();
      timers.forEach(clearTimeout);
    };
    // The keys contain everything that matters from `options`.
  }, [sources.map(keyOf).join("\n"), round]);

  return {
    of: (source: string): Statistics => ({ ...results[source], loading: results[source]?.key !== keyOf(source) }),
    retry() {
      setResults((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => !v.error)));
      setRound((n) => n + 1);
    },
  };
}

type Opening = Awaited<ReturnType<typeof api.opening>>;
const openings = new Map<string, Opening>();
/** No named opening line is longer. */
const LONGEST = 40;

/** Name of the last named position on the way to the current one. */
export function useOpening(fens: string[]): Opening | undefined {
  return useRemote(`opening ${fens.slice(0, LONGEST).join()}`, async (signal) => {
    for (const fen of fens.slice(0, LONGEST).reverse()) {
      let found = openings.get(fen);
      if (found === undefined) {
        found = await api.opening(fen, signal);
        openings.set(fen, found);
      }
      if (found) return found;
    }
    return null;
  }).data;
}

/**
 * Index of the last position that `has` games, given that the final one has none. Bisection needs few requests, and
 * where a line leaves the database and returns by transposition any of its exits is a good answer.
 */
export async function lastWithGames(fens: string[], has: (fen: string) => Promise<boolean>): Promise<number | null> {
  let [low, high] = [0, fens.length - 1];
  if (high < 1 || !(await has(fens[0]!))) return null;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (await has(fens[middle]!)) low = middle;
    else high = middle;
  }
  return low;
}

export function useEnd(source: string, fens: string[], options: Options, active: boolean) {
  const filter = filterOf(options, source);
  return useRemote(active ? `end ${source} ${JSON.stringify(filter)} ${fens.join()}` : null, async (signal) => {
    if (source !== MASTERS) return lastWithGames(fens, async (fen) => (await api.explorer(source, fen, filter, signal)).total > 0);
    // Only from memory: searching would cost Lichess several requests.
    const index = fens.findLastIndex((fen) => (knownMasters(fen)?.total ?? 0) > 0);
    return index < 0 ? null : index;
  });
}
