/** Selected games. With `all`, `ids` are the exceptions, so that "all 119,252" needs no list. */
export interface Selection {
  all: boolean;
  ids: ReadonlySet<number>;
}

export const NONE: Selection = { all: false, ids: new Set() };
export const ALL: Selection = { all: true, ids: new Set() };

export const isSelected = (s: Selection, id: number) => s.all !== s.ids.has(id);
export const countSelected = (s: Selection, total: number) => (s.all ? Math.max(0, total - s.ids.size) : s.ids.size);

/** Selects or deselects several games at once. */
export function mark(s: Selection, ids: Iterable<number>, on: boolean): Selection {
  const next = new Set(s.ids);
  for (const id of ids) {
    if (s.all === on) next.delete(id);
    else next.add(id);
  }
  return { all: s.all, ids: next };
}
export const toggle = (s: Selection, id: number) => mark(s, [id], !isSelected(s, id));
