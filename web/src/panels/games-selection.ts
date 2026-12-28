/** A game in one of the databases; the number alone is not enough where games of several databases stand in one list. */
export interface Ref {
  source: string;
  id: number;
}
const keyOf = ({ source, id }: Ref) => `${source} ${id}`;

/** Selected games. With `all`, `games` are the exceptions, so that "all 119,252" needs no list. */
export interface Selection {
  all: boolean;
  games: ReadonlyMap<string, Ref>;
}

export const NONE: Selection = { all: false, games: new Map() };
export const ALL: Selection = { all: true, games: new Map() };

export const isSelected = (s: Selection, game: Ref) => s.all !== s.games.has(keyOf(game));
export const countSelected = (s: Selection, total: number) => (s.all ? Math.max(0, total - s.games.size) : s.games.size);

/** Selects or deselects several games at once. */
export function mark(s: Selection, games: Iterable<Ref>, on: boolean): Selection {
  const next = new Map(s.games);
  for (const { source, id } of games) {
    const key = keyOf({ source, id });
    if (s.all === on) next.delete(key);
    else next.set(key, { source, id });
  }
  return { all: s.all, games: next };
}
export const toggle = (s: Selection, game: Ref) => mark(s, [game], !isSelected(s, game));
