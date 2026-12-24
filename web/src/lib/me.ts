// Under which names the user plays. The only place that knows; every window reads it from here.
import { api } from "./api";
import { refresh } from "./state";
import { createStore } from "./store";

interface Me {
  names: string[];
  /** False until the server has answered. */
  loaded: boolean;
}

/** The name of the setting is older than this file; a single name was allowed as well. */
const SETTING = "player";
export const me = createStore<Me>({ names: [], loaded: false });

const tidy = (names: unknown[]) => [...new Set(names.filter((n) => typeof n === "string").map((n) => n.trim()))].filter(Boolean);

export async function loadMe() {
  const saved = await api.setting<unknown>(SETTING);
  me.set({ names: tidy(Array.isArray(saved) ? saved : [saved]), loaded: true });
}

export async function saveMe(names: string[]) {
  const wanted = tidy(names);
  await api.saveSetting(SETTING, wanted);
  me.set({ names: wanted, loaded: true });
  refresh();
}

export const useMe = () => me.use((s) => s.names);

/** All own names as the `player` of a filter: exactly these names, separated by semicolons. */
export const asPlayer = (names: readonly string[]) => names.map((n) => `"${n}"`).join(";");

/** Which side the user has in a game; none in games of others and in games against oneself. */
export function mySide(game: { white: string; black: string }, names: readonly string[]): "white" | "black" | null {
  const has = (name: string) => names.some((n) => n.toLowerCase() === name.trim().toLowerCase());
  const white = has(game.white);
  return white === has(game.black) ? null : white ? "white" : "black";
}
