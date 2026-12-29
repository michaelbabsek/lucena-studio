// Which games a table shows: those chosen in the file explorer, shared with it, or all games of a player.
import { useDeferredValue, useMemo } from "react";
import type { Filter, GamesOf, Sort } from "@/lib/api";
import { useCollections, useSources } from "@/lib/data";
import { START_FEN, fenAt } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { type Who, decode, labelOf, people, personOf } from "@/lib/people";
import { state, useBoard } from "@/lib/state";
import { getDock, view as windows } from "@/workspace/dock";
import { clean, setScope } from "./games-filters";
import type { Query } from "./games-rows";
import { sortFor } from "./games-view";
import { buildTree, flatten } from "./library-tree";
import { readFilter, savePlayerFilter } from "./player-filter-store";
import type { PanelParams, PanelProps } from "./types";

/** Whether every game is one of this player: a part of a name can mean several people. */
export const isOnePlayer = (filter: Filter) => /^\s*"[^";]+"\s*$/.test(filter.player ?? "");

export interface GamesScope {
  of: GamesOf;
  who?: Who;
  /** The filter as the user sees it, without the position of a board that is followed. */
  filter: Filter;
  setFilter: (filter: Filter) => void;
  /** Whose side all games are seen from. */
  view?: "player";
  /** Results count for one player: `view`, or else the player of the filter. */
  sided: boolean;
  /** The rows name the opponent only, because the player is the same in all of them. */
  opponents: boolean;
  /** What the backend is asked. */
  query: Query;
  /** What is saved, shown as equal, or exported under a name: the filter with the position. */
  fixed: Filter;
  /** Name of the folder, the database or the player. */
  place: string;
  /** All games there without a filter, if known. */
  everything?: number;
  position?: number;
  setPosition: (board: number | undefined) => void;
  setSort: (sort: Sort, descending: boolean) => void;
  /** Whether anything but the place limits the games. */
  filtered: boolean;
  clear: () => void;
}

export function useGamesScope({ id, params, update }: PanelProps): GamesScope {
  const { t } = useI18n();
  const selection = state.use((s) => s.selection);
  const sources = useSources().data;
  const collections = useCollections().data;
  const tree = useMemo(() => flatten(buildTree(collections ?? [])), [collections]);
  const list = people.use((s) => s.list);

  const options = params.options ?? {};
  // Every window of a player gets a new filter at once, so the options of this render may be old by now.
  const setOptions = (change: Record<string, string | number | boolean>) =>
    update({ options: { ...((getDock()?.getPanel(id)?.params as PanelParams | undefined)?.options ?? options), ...change } });

  const encoded = options.who;
  const who = useMemo(() => decode(encoded), [encoded]);
  const saved = options.filter;
  const filter: Filter = useMemo(() => {
    if (!who) return selection.filter;
    // The backend knows whose games these are; another player beside that would be refused.
    const { player: _player, collection: _collection, ...rest } = readFilter({ filter: saved ?? "{}" });
    return rest;
  }, [who, saved, selection]);
  const view = who ? "player" : undefined;
  const sided = !!view || !!filter.player;
  const opponents = !!view || isOnePlayer(filter);

  // A closed board is no longer a filter, unless the layout has no board at all.
  const shown = windows.use((s) => s.shown);
  const chosen = Number(options.position) || undefined;
  const position = chosen && shown.length && !shown.includes(chosen) ? undefined : chosen;
  // The start position is in every game, so it is no filter.
  const linked = useBoard(position ?? 0);
  const fen = useDeferredValue(fenAt(linked.tree, linked.path));
  const live = position && fen !== START_FEN ? fen : undefined;
  const fixed = useMemo(() => clean({ ...filter, ...(live && { fen: live }) }, !!view), [filter, live, view]);

  const sort = sortFor((options.sort as Sort | undefined) ?? "date", opponents);
  const descending = options.descending !== false;
  const { source } = selection;
  const of: GamesOf = useMemo(() => (who ? { who } : { source }), [who, source]);
  const query: Query = useMemo(() => ({ ...of, filter: fixed, sort, descending }), [of, fixed, sort, descending]);

  const collection = tree.find((c) => c.id === filter.collection);
  const database = sources?.find((s) => s.id === source);
  const mine = source === "mine";
  const setFilter = (next: Filter) => {
    if (who) savePlayerFilter(who, clean(next, true));
    // The folder is a place and has a control of its own.
    else setScope({ source, filter: { ...next, collection: filter.collection } });
  };
  const setPosition = (board: number | undefined) => setOptions({ position: board ?? 0 });
  return {
    of,
    who,
    filter,
    setFilter,
    view,
    sided,
    opponents,
    query,
    fixed,
    place: who ? labelOf(personOf(who, list) ?? { who }) : mine ? (collection?.name ?? t("games.allMine")) : (database?.name ?? source),
    everything: who ? undefined : mine ? (collection?.total ?? tree.reduce((n, c) => n + (c.sample ? 0 : c.games), 0)) : database?.games,
    position,
    setPosition,
    setSort: (by, down) => setOptions({ sort: by, descending: down }),
    filtered: !!position || Object.keys(filter).some((k) => k !== "collection"),
    clear: () => {
      setPosition(undefined);
      setFilter({});
    },
  };
}
