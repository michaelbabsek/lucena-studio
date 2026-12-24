import type { Collection } from "@/lib/api";

export interface TreeNode extends Collection {
  depth: number;
  /** Games including all subfolders. */
  total: number;
  children: TreeNode[];
}

export function buildTree(collections: Collection[]): TreeNode[] {
  const byName = [...collections].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const known = new Set(collections.map((c) => c.id));
  const below = (parent: number | null, depth: number): TreeNode[] =>
    byName
      .filter((c) => (c.parent !== null && known.has(c.parent) ? c.parent : null) === parent)
      .map((c) => {
        const children = below(c.id, depth + 1);
        return { ...c, depth, children, total: children.reduce((n, child) => n + child.total, c.games) };
      });
  return below(null, 0);
}

export const flatten = (nodes: TreeNode[]): TreeNode[] => nodes.flatMap((n) => [n, ...flatten(n.children)]);
