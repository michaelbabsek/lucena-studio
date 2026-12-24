// Decides whether a layout differs from its saved state in a way the user would call a change.
import type { SerializedDockview } from "dockview-react";
import type { PanelParams } from "@/panels/types";

export interface Outline {
  /** Arrangement and content of the windows. */
  shape: string;
  /** Size of every part relative to its neighbours. */
  shares: number[];
}

interface Node {
  type: "leaf" | "branch";
  data: Node[] | { views: string[] };
  size?: number;
}

/** Below this share a size difference comes from rounding or from resizing the browser window. */
const TOLERANCE = 0.02;

export function outline(json: SerializedDockview): Outline {
  const shares: number[] = [];
  // Which window is in front, whether an engine runs and the inner state of windows do not count.
  const panel = (id: string) => {
    const { kind, board, engine, source, lines, threads, depth } = (json.panels[id]?.params ?? {}) as Partial<PanelParams>;
    return [kind, board, engine, source, lines, threads, depth].join(":");
  };
  const group = (views: string[]) => views.map(panel).join(",");
  const walk = (node: Node): string => {
    if (!Array.isArray(node.data)) return `[${group(node.data.views)}]`;
    const total = node.data.reduce((sum, child) => sum + (child.size ?? 0), 0) || 1;
    return `(${node.data
      .map((child) => {
        shares.push((child.size ?? 0) / total);
        return walk(child);
      })
      .join("")})`;
  };
  const root = walk(json.grid.root as unknown as Node);
  const loose = (groups: unknown) => ((groups ?? []) as { data?: { views: string[] } }[]).map((g) => group(g.data?.views ?? [])).join("|");
  return { shape: `${json.grid.orientation}${root}~${loose(json.floatingGroups)}~${loose(json.popoutGroups)}`, shares };
}

export const sameOutline = (a: Outline, b: Outline) =>
  a.shape === b.shape && a.shares.length === b.shares.length && a.shares.every((share, i) => Math.abs(share - (b.shares[i] ?? 0)) < TOLERANCE);
