// The two views of the files: what the user has made, and what there is to look things up in. The chosen games are the
// same for the whole program (`state.selection`), so a view brings its own ones along and comes back to them later.
import { useEffect } from "react";
import type { Collection, Source } from "@/lib/api";
import { useCollections, useSources } from "@/lib/data";
import { state } from "@/lib/state";
import { createStore } from "@/lib/store";
import { type SavedFilter, type Scope, sameScope, saved, setScope } from "@/panels/games-filters";
import { session, setFiles } from "./session";

export type FilesView = "own" | "public";

export const filesView = createStore<{ view: FilesView; last: Partial<Record<FilesView, Scope>> }>({ view: "own", last: {} });

/** Where these games are listed. A saved filter belongs to the user, whatever database it looks into. */
export function homeOf(scope: Scope, collections: readonly Collection[], filters: readonly SavedFilter[]): FilesView {
  if (filters.some((f) => sameScope(f, scope))) return "own";
  const { collection } = scope.filter;
  return scope.source === "mine" && !collections.some((c) => c.sample && c.id === collection) ? "own" : "public";
}

/** What a view shows the first time; nothing if there is no database to look things up in. */
export function firstScope(view: FilesView, collections: readonly Collection[], sources: readonly Source[]): Scope | undefined {
  if (view === "own") return { source: "mine", filter: {} };
  const sample = collections.find((c) => c.sample);
  return sources[0] ? { source: sources[0].id, filter: {} } : sample && { source: "mine", filter: { collection: sample.id } };
}

/** For the bar at the left, which is always there: the view follows games that were chosen elsewhere. */
export function useFilesView() {
  const collections = useCollections().data;
  const sources = useSources().data;
  const view = filesView.use((s) => s.view);
  const scope = state.use((s) => s.selection);
  const sample = !!collections?.some((c) => c.sample && c.id === scope.filter.collection);
  // Only another database or folder changes the view, not every word typed into the search.
  useEffect(() => {
    if (collections) filesView.set({ view: homeOf(state.get().selection, collections, saved.get().filters) });
  }, [scope.source, sample, !collections]);

  /** Unfolds a view, or folds the files away if it is the one in front. */
  const toggle = (next: FilesView) => {
    const { open } = session.get().files;
    if (open && next === view) return setFiles({ open: false });
    if (next !== view) {
      const known = collections ?? [];
      const now = state.get().selection;
      const { last } = filesView.get();
      const fits = homeOf(now, known, saved.get().filters) === view;
      const target = last[next] ?? firstScope(next, known, sources ?? []);
      filesView.set({ view: next, last: fits ? { ...last, [view]: now } : last });
      if (target) setScope(target);
    }
    setFiles({ open: true });
  };
  return { view, toggle };
}
