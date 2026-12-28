// What the windows of a player remember, also in the form of older versions, and how names become one person.
import type { Filter, Speed } from "@/lib/api";
import { type Person, type Who, ONLINE, decode, encode, labelOf, personOf } from "@/lib/people";
import type { Found, Side } from "./player-api";
import type { PanelParams } from "./types";

export type Options = NonNullable<PanelParams["options"]>;

const SPEEDS: Speed[] = ["classical", "rapid", "blitz", "bullet", "correspondence"];
const filled = (value: unknown): value is string => typeof value === "string" && value !== "";
const isSide = (value: unknown): value is Side => value === "white" || value === "black";
const rating = (value: unknown) => {
  const elo = Math.round(Number(value));
  return value !== true && elo > 0 ? elo : undefined;
};

/** The filter that older versions kept in options of its own. */
function oldFilter({ speeds, minElo, maxElo }: Options): Filter {
  const chosen = filled(speeds) ? SPEEDS.filter((s) => speeds.split(",").includes(s)) : [];
  const [min, max] = [rating(minElo), rating(maxElo)];
  return {
    ...(chosen.length && chosen.length < SPEEDS.length && { speeds: chosen }),
    ...(min && { minElo: min }),
    ...(max && { maxElo: max }),
    ...((min || max) && { eloOf: "opponent" as const }),
  };
}

/**
 * The options of a window with the moves of a player. Older versions had several views in it with a filter of their own,
 * and before that one database in `source` with a plain name in `player`, where `side` was the user's own colour.
 */
export function migrate({ source = "broadcasts", options = {} }: Pick<PanelParams, "source" | "options">): Options {
  const { who, player, side, filter, explorerHeld } = options;
  const known = !!decode(who);
  if (!known && !filled(player)) return {};
  const old = oldFilter(options);
  const out: Options = { who: known ? (who as string) : encode([{ source, name: player as string }]) };
  if (isSide(side)) out.side = known === (side === "white") ? "white" : "black";
  if (filled(filter)) out.filter = filter;
  else if (Object.keys(old).length) out.filter = JSON.stringify(old);
  if (filled(explorerHeld)) out.explorerHeld = explorerHeld;
  return out;
}

/** Whom a window is about, if it is one of the two windows of a player. */
export function whoOf(params: PanelParams | undefined): Who | undefined {
  if (params?.kind === "players") return decode(migrate(params).who);
  return params?.kind === "games" ? decode(params.options?.who) : undefined;
}

/** The player of a window: the names saved with it, and those the user has connected with them since. */
export function playerOf(params: PanelParams, list: Person[]): { who: Who; name: string } | undefined {
  const who = whoOf(params);
  if (!who) return undefined;
  const person = personOf(who, list);
  return { who: person?.who ?? who, name: labelOf(person ?? { who }) };
}

/** A name from a database comes before the name of an account, because the first one is shown as the title. */
export const realNameFirst = (who: Who): Who => [...who].sort((a, b) => Number(a.source === ONLINE) - Number(b.source === ONLINE));

export interface Hit {
  who: Who;
  name: string;
  games: number;
  elo: number | null;
  last: string;
}
/** Names the user has connected are one hit. */
export function hitsOf(found: Found[], list: Person[]): Hit[] {
  const out: Hit[] = [];
  for (const f of found) {
    const person = personOf([f.who], list);
    const known = person && out.find((h) => h.who === person.who);
    if (known) {
      known.games += f.games;
      known.elo = Math.max(known.elo ?? 0, f.elo ?? 0) || null;
      if (f.last > known.last) known.last = f.last;
    } else out.push({ who: person?.who ?? [f.who], name: person ? labelOf(person) : f.who.name, games: f.games, elo: f.elo, last: f.last });
  }
  return out;
}
