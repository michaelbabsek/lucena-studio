import { useEffect, useState } from "react";
import { type Collection, type EngineInfo, type Source, api } from "./api";
import { state } from "./state";

export interface Remote<T> {
  data: T | undefined;
  error: Error | null;
  loading: boolean;
  reload: () => void;
}

/**
 * Loads data whenever `key` changes and aborts the older request. The previous data stays visible while loading.
 * Pass `null` as key to load nothing.
 */
export function useRemote<T>(key: string | null, load: (signal: AbortSignal) => Promise<T>): Remote<T> {
  const [result, setResult] = useState<{ data?: T; error: Error | null; loading: boolean }>({ error: null, loading: key !== null });
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (key === null) return setResult({ error: null, loading: false });
    const abort = new AbortController();
    setResult((r) => ({ ...r, loading: true }));
    load(abort.signal).then(
      (data) => !abort.signal.aborted && setResult({ data, error: null, loading: false }),
      (e: unknown) => !abort.signal.aborted && setResult({ error: e instanceof Error ? e : new Error(String(e)), loading: false }),
    );
    return () => abort.abort();
    // `load` is a new function on every render; `key` says when it means something else.
  }, [key, round]);
  return { data: result.data, error: result.error, loading: result.loading, reload: () => setRound((n) => n + 1) };
}

/** Reference databases never change; the user's own games and the fetched accounts do. */
export const changes = (source: string | undefined) => source === "mine" || source === "online";
/** A number for the key of `useRemote` that is new whenever games of this database changed. */
export function useRevisionOf(source: string | undefined): number {
  return state.use((s) => (changes(source) ? s.revision : 0));
}

/** These three reload by themselves when stored games change. */
export function useSources(): Remote<Source[]> {
  return useRemote(`sources ${state.use((s) => s.revision)}`, api.sources);
}
export function useCollections(): Remote<Collection[]> {
  return useRemote(`collections ${state.use((s) => s.revision)}`, () => api.collections());
}
let engines: Promise<EngineInfo[]> | undefined;
export function useEngines(): Remote<EngineInfo[]> {
  return useRemote("engines", () => (engines ??= api.engines().catch((e: unknown) => {
    engines = undefined;
    throw e;
  })));
}
