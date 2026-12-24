import { useSyncExternalStore } from "react";

/** Minimal external store. Selectors must return a part of the state, not a new object. */
export function createStore<T extends object>(initial: T) {
  let state = initial;
  const listeners = new Set<() => void>();
  const get = () => state;
  const set = (change: Partial<T> | ((s: T) => Partial<T>)) => {
    state = { ...state, ...(typeof change === "function" ? change(state) : change) };
    for (const l of listeners) l();
  };
  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  };
  const use = <R>(select: (s: T) => R) => useSyncExternalStore(subscribe, () => select(state));
  return { get, set, subscribe, use };
}
