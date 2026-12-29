// Loads the pages of a game list that are on screen and forgets those far away.
import { useCallback, useEffect, useRef, useState } from "react";
import { type Filter, type GameTally, type GamesOf, type ListedGame, type Sort, api } from "@/lib/api";
import { changes, useRevisionOf } from "@/lib/data";
import type { Ref } from "./games-selection";

/** What a list shows. `T` keeps the two ways to say whose games are meant apart. */
export type Query<T extends GamesOf = GamesOf> = T & {
  filter: Filter;
  sort: Sort;
  descending: boolean;
};

/** Counts up when games of the list may have changed. */
export const useRevision = (of: GamesOf) => useRevisionOf(of.who ? of.who.find((m) => changes(m.source))?.source : of.source);

const PAGE = 200;
const KEEP = 40;
/** The most rows the backend returns at once. */
const BATCH = 1000;

/** The games in the rows `from` to `to` (exclusive), in list order. */
export async function fetchRefs(query: Query, from: number, to: number): Promise<Ref[]> {
  const parts: Ref[][] = [];
  const offsets = Array.from({ length: Math.ceil((to - from) / BATCH) }, (_, i) => from + i * BATCH);
  const work = async () => {
    for (let offset = offsets.shift(); offset !== undefined; offset = offsets.shift()) {
      const page = await api.games({ ...query, offset, limit: Math.min(BATCH, to - offset) });
      parts[(offset - from) / BATCH] = page.games.map(({ source, id }) => ({ source, id }));
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  return parts.flat();
}

interface Loaded {
  query: string;
  key: string;
  total: number;
  tally: GameTally;
  pages: Map<number, ListedGame[]>;
}

export function useGameRows(query: Query, first: number, last: number) {
  const revision = useRevision(query);
  const [round, setRound] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState<{ key: string; error: Error } | null>(null);
  const running = useRef(new Map<number, AbortController>());
  const latest = useRef(loaded);
  latest.current = loaded;

  const name = JSON.stringify(query);
  const key = `${name} ${revision} ${round}`;
  const fresh = loaded?.key === key;
  // Another filter starts at the top; changed games keep the place.
  const from = loaded?.query === name ? Math.floor(first / PAGE) : 0;
  const to = loaded?.query === name ? Math.floor(last / PAGE) : 0;

  useEffect(() => {
    const requests = running.current;
    return () => {
      for (const request of requests.values()) request.abort();
      requests.clear();
    };
  }, [key]);

  useEffect(() => {
    const load = (page: number) => {
      const abort = new AbortController();
      running.current.set(page, abort);
      api.games({ ...query, limit: PAGE, offset: page * PAGE }, abort.signal).then(
        ({ total, tally, games }) => {
          if (abort.signal.aborted) return;
          running.current.delete(page);
          setFailed(null);
          setLoaded((l) => {
            const pages = new Map(l?.key === key ? [...l.pages].filter(([p]) => Math.abs(p - page) < KEEP) : []);
            return { query: name, key, total, tally, pages: pages.set(page, games) };
          });
        },
        (e: unknown) => {
          if (abort.signal.aborted) return;
          running.current.delete(page);
          setFailed({ key, error: e instanceof Error ? e : new Error(String(e)) });
        },
      );
    };
    // While the scroll bar is dragged, pages fly past that nobody will read.
    const timer = setTimeout(
      () => {
        for (const [page, request] of running.current) {
          if (page >= from && page <= to) continue;
          request.abort();
          running.current.delete(page);
        }
        const known = latest.current?.key === key ? latest.current.pages : undefined;
        for (let page = from; page <= to; page++) if (!known?.has(page) && !running.current.has(page)) load(page);
      },
      fresh ? 40 : 0,
    );
    return () => clearTimeout(timer);
    // `key` stands for the query.
  }, [key, from, to, fresh]);

  const row = useCallback((index: number) => loaded?.pages.get(Math.floor(index / PAGE))?.[index % PAGE], [loaded]);
  /** The games of a range, from memory where possible. */
  const refs = async (start: number, end: number) => {
    const known: Ref[] = [];
    for (let i = start; i < end; i++) {
      const game = row(i);
      if (!game) return fetchRefs(query, start, end);
      known.push(game);
    }
    return known;
  };
  return {
    row,
    refs,
    total: loaded?.total ?? 0,
    tally: loaded?.tally,
    /** Changes when the rows of another query are shown. */
    shown: loaded?.query,
    loading: !fresh,
    error: failed?.key === key ? failed.error : null,
    retry: () => setRound((n) => n + 1),
  };
}
