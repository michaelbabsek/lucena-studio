// The filter of a player: one for all windows of this person, kept in their options.
import type { Filter } from "@/lib/api";
import { type Who, encode, samePerson } from "@/lib/people";
import { getDock } from "@/workspace/dock";
import { migrate, whoOf } from "./player-logic";
import type { PanelParams } from "./types";

/** Without conditions on whose games these are: the window says that, and the backend refuses both together. */
export function readFilter(options: PanelParams["options"]): Filter {
  try {
    const filter: unknown = JSON.parse(String(options?.filter ?? "{}"));
    if (!filter || typeof filter !== "object" || Array.isArray(filter)) return {};
    const { player: _player, collection: _collection, ...rest } = filter as Filter;
    return rest;
  } catch {
    return {};
  }
}

/** Changes every window that shows this person. */
export function changePlayerWindows(who: Who, change: Record<string, string | number | boolean | undefined>) {
  for (const panel of getDock()?.panels ?? []) {
    const params = panel.params as PanelParams | undefined;
    if (!params || !samePerson(whoOf(params) ?? [], who)) continue;
    const before = params.kind === "players" ? migrate(params) : params.options;
    const options = Object.fromEntries(Object.entries({ ...before, ...change }).filter(([, v]) => v !== undefined)) as PanelParams["options"];
    panel.api.updateParameters({ ...params, options });
  }
}

export const savePlayerFilter = (who: Who, filter: Filter) => changePlayerWindows(who, { filter: Object.keys(filter).length ? JSON.stringify(filter) : undefined });
/** After names were connected or separated. */
export const savePlayerWho = (who: Who, next: Who) => changePlayerWindows(who, { who: encode(next) });
