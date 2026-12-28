// Takes the windows of a kind that no longer exists out of a stored layout.
import type { SerializedDockview } from "dockview-react";

interface Views {
  views: string[];
  activeView?: string;
  id?: string;
}
interface Node {
  type: "leaf" | "branch";
  data: Node[] | Views;
  size?: number;
}
interface Loose {
  data?: Views;
  grid?: { root: Node };
  gridReferenceGroup?: string;
}

/** The layout without these windows, or nothing if no other window is left. A layout without them is returned as it is. */
export function withoutKind(json: SerializedDockview, kind: string): SerializedDockview | undefined {
  const gone = new Set(Object.entries(json.panels).flatMap(([id, p]) => ((p.params as { kind?: string } | undefined)?.kind === kind ? [id] : [])));
  if (!gone.size) return json;
  const panels = Object.fromEntries(Object.entries(json.panels).filter(([id]) => !gone.has(id)));
  if (!Object.keys(panels).length) return undefined;

  /** Places that a detached window would have come back to. */
  const abandoned = new Set<string>();
  const group = (data: Views): Views | null => {
    const views = data.views.filter((id) => !gone.has(id));
    // A place that was empty before belongs to a detached window.
    if (!views.length && (data.views.length || abandoned.has(data.id ?? ""))) return null;
    return { ...data, views, activeView: data.activeView && views.includes(data.activeView) ? data.activeView : views[0] };
  };
  const prune = (node: Node): Node | null => {
    if (!Array.isArray(node.data)) {
      const data = group(node.data);
      return data && { ...node, data };
    }
    const kept = node.data.flatMap((child) => prune(child) ?? []);
    if (!kept.length) return null;
    // The others share the space.
    const total = (list: Node[]) => list.reduce((sum, child) => sum + (child.size ?? 0), 0);
    const factor = kept.length < node.data.length && total(kept) ? total(node.data) / total(kept) : 1;
    return { ...node, data: factor === 1 ? kept : kept.map((child) => ({ ...child, size: (child.size ?? 0) * factor })) };
  };
  const loose = <T,>(list: T[] | undefined): T[] | undefined =>
    list?.flatMap((item) => {
      const { data, grid, gridReferenceGroup } = item as Loose;
      const [left, root] = [data && group(data), grid && prune(grid.root)];
      if (left || root) return { ...item, ...(left && { data: left }), ...(root && { grid: { ...grid, root } }) };
      if (gridReferenceGroup) abandoned.add(gridReferenceGroup);
      return [];
    });

  const floatingGroups = loose(json.floatingGroups);
  const popoutGroups = loose(json.popoutGroups);
  const root = prune(json.grid.root as unknown as Node);
  // Everything that is left floats: the empty grid is one group without windows.
  const grid = { ...json.grid, root: (root ?? { type: "branch", data: [], size: json.grid.root.size }) as unknown as SerializedDockview["grid"]["root"] };
  const { activeGroup: _, ...rest } = json;
  return { ...rest, grid, panels, ...(floatingGroups && { floatingGroups }), ...(popoutGroups && { popoutGroups }) };
}
