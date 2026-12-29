// An opening repertoire is one tree of moves for one colour, stored as PGN. Everything here is pure; `books.ts` has the state.
import { type MoveNode, type Path, START_FEN, type Tree, countWritten, emptyTree, header, nodeAt, nodesAlong, parseGames, updateNode } from "./game";

export type Side = "white" | "black";

/** What makes two positions the same: pieces, side to move, castling and en passant, but not the counters. */
export const positionKey = (fen: string) => fen.split(" ").slice(0, 4).join(" ");

const sideToMove = (fen: string): Side => (fen.split(" ")[1] === "b" ? "black" : "white");

/** Moves of `b` that `a` lacks are appended, so the order of `a` stays. */
function mergeMoves(a: MoveNode[], b: MoveNode[]): MoveNode[] {
  if (!b.length) return a;
  const out = [...a];
  for (const node of b) {
    const at = out.findIndex((n) => n.uci === node.uci);
    const known = out[at];
    if (!known) out.push({ ...node, children: mergeMoves([], node.children) });
    else
      out[at] = {
        ...known,
        comment: known.comment || node.comment,
        before: known.before || node.before,
        nags: known.nags.length ? known.nags : node.nags,
        children: mergeMoves(known.children, node.children),
      };
  }
  return out;
}

export const mergeTrees = (a: Tree, b: Tree): Tree => ({ ...a, comment: a.comment || b.comment, children: mergeMoves(a.children, b.children) });

/**
 * All games of a PGN as one tree. Games that do not begin in the starting position cannot be part of it. `unread` counts
 * moves that make no sense, for example with letters of another language, and everything after them. `first` is the first
 * game as it was, with its headers.
 */
export function readBook(pgn: string): { tree: Tree; games: number; skipped: number; unread: number; first?: Tree } {
  const all = parseGames(pgn);
  const usable = all.filter((t) => t.start === START_FEN);
  // The names and results of the games say nothing about the whole.
  const tree = usable.reduce(mergeTrees, emptyTree());
  const unread = countWritten(pgn) - all.reduce((sum, t) => sum + countMoves(t.children), 0);
  return { tree, games: usable.length, skipped: all.length - usable.length, unread, first: usable[0] };
}

export interface Place {
  path: Path;
  /** Missing for the starting position. */
  node?: MoveNode;
}

/** Where every position occurs; more than one place means that lines transpose. */
export function placesOf(tree: Tree): Map<string, Place[]> {
  const out = new Map<string, Place[]>([[positionKey(tree.start), [{ path: [] }]]]);
  const walk = (list: MoveNode[], parent: Path) =>
    list.forEach((node, i) => {
      const path = [...parent, i];
      const key = positionKey(node.fen);
      const known = out.get(key);
      if (known) known.push({ path, node });
      else out.set(key, [{ path, node }]);
      walk(node.children, path);
    });
  walk(tree.children, []);
  return out;
}

/** The moves of the repertoire in a position, whichever line they belong to. */
export function movesFrom(tree: Tree, places: Place[]): MoveNode[] {
  const all = places.flatMap((p) => (p.node ?? tree).children);
  return all.filter((n, i) => all.findIndex((m) => m.uci === n.uci) === i);
}

/** A position in which the user has to know the next move. */
export interface Drill {
  key: string;
  fen: string;
  path: Path;
  /** The opponent's move that led here. */
  last?: string;
  /** Every move of the repertoire is a right answer, the first one is the main move. */
  answers: MoveNode[];
}

export function drillsOf(tree: Tree, side: Side): Drill[] {
  return [...placesOf(tree)].flatMap(([key, places]) => {
    const [first] = places;
    const fen = first?.node?.fen ?? tree.start;
    if (!first || sideToMove(fen) !== side) return [];
    const answers = movesFrom(tree, places);
    return answers.length ? [{ key, fen, path: first.path, last: first.node?.uci, answers }] : [];
  });
}

/** Any of the drills, but not the one that was just asked if there is another. `random` is from 0 to 1. */
export function pickDrill<T extends Drill>(drills: T[], previous: string | undefined, random = Math.random()): T | undefined {
  const others = drills.filter((d) => d.key !== previous);
  const from = others.length ? others : drills;
  return from[Math.min(from.length - 1, Math.floor(random * from.length))];
}

/** Adds a line from the starting position. Known moves are followed; new ones come with their comments. */
export function addLine(tree: Tree, line: readonly MoveNode[]): { tree: Tree; path: Path; added: number } {
  const single = line.reduceRight<MoveNode[]>((children, node) => [{ ...node, children }], []);
  let list = tree.children;
  let added = 0;
  for (const node of line) {
    const known = list.find((n) => n.uci === node.uci);
    if (!known) added++;
    list = known?.children ?? [];
  }
  const merged = added ? { ...tree, children: mergeMoves(tree.children, single) } : tree;
  const path: number[] = [];
  list = merged.children;
  for (const node of line) {
    const at = list.findIndex((n) => n.uci === node.uci);
    path.push(at);
    list = list[at]?.children ?? [];
  }
  return { tree: merged, path, added };
}

const noted = (a: MoveNode, b: MoveNode) => (!b.comment || a.comment === b.comment) && b.nags.every((n) => a.nags.includes(n));

/** Whether a known line has comments or symbols that the repertoire lacks. */
export function hasNews(tree: Tree, line: readonly MoveNode[]): boolean {
  const { path, added } = addLine(tree, line);
  return !added && lineTo(tree, path).some((n, i) => !noted(n, line[i] as MoveNode));
}

/** Takes over the comments and symbols of a known line. */
export function takeNotes(tree: Tree, line: readonly MoveNode[]): Tree {
  const { path } = addLine(tree, line);
  return line.reduce((t, { comment, nags }, i) => {
    const at = path.slice(0, i + 1);
    const old = nodeAt(t, at);
    return updateNode(t, at, { comment: comment || old?.comment, nags: nags.length ? nags : old?.nags });
  }, tree);
}

/** Whether every move of `part` is in `whole` as well, with its comments and symbols. */
export function containsTree(whole: Tree, part: Tree): boolean {
  const inside = (a: MoveNode[], b: MoveNode[]): boolean => b.every((node) => a.some((n) => n.uci === node.uci && noted(n, node) && inside(n.children, node.children)));
  return whole.start === part.start && inside(whole.children, part.children);
}

export const countMoves = (list: readonly MoveNode[]): number => list.reduce((sum, n) => sum + 1 + countMoves(n.children), 0);

export const lineTo = (tree: Tree, path: Path): MoveNode[] => (nodeAt(tree, path) ? nodesAlong(tree, path) : []);

/** The event of a board that shows a repertoire. */
export const LINES = "Repertoire";
/** Whether a board shows lines from the starting position and not a game. */
export const showsLines = (tree: Tree) => tree.start === START_FEN && ["", LINES].includes(header(tree, "Event")) && !header(tree, "White") && !header(tree, "Black");

/** The path along a line, as far as the tree knows it. */
export function follow(tree: Tree, line: readonly MoveNode[]): Path {
  const path: number[] = [];
  let list = tree.children;
  for (const { uci } of line) {
    const at = list.findIndex((n) => n.uci === uci);
    if (at < 0) break;
    path.push(at);
    list = list[at]?.children ?? [];
  }
  return path;
}

/** A repertoire with the moves, comments and symbols somebody added on a board. Theirs win. */
export function withOwn(book: Tree, own: Tree): Tree {
  const join = (known: MoveNode[], added: MoveNode[]): MoveNode[] => {
    const out = known.map((n) => {
      const mine = added.find((m) => m.uci === n.uci);
      return mine ? { ...n, comment: mine.comment || n.comment, before: mine.before || n.before, nags: mine.nags.length ? mine.nags : n.nags, children: join(n.children, mine.children) } : n;
    });
    return [...out, ...added.filter((m) => !known.some((n) => n.uci === m.uci))];
  };
  return { ...book, headers: { Event: LINES }, comment: own.comment || book.comment, children: join(book.children, own.children) };
}

/** What a tree has beyond a repertoire, and the moves up to `path`. Enough to restore it together with the repertoire. */
export function beyond(tree: Tree, path: Path, book: Tree): { tree: Tree; path: Path } {
  const rest = (nodes: MoveNode[], known: MoveNode[], way: Path | null): MoveNode[] =>
    nodes.flatMap((node, i) => {
      const same = known.find((n) => n.uci === node.uci);
      const on = way?.[0] === i;
      const children = rest(node.children, same?.children ?? [], on ? way.slice(1) : null);
      return on || children.length || !same || !noted(same, node) ? [{ ...node, children }] : [];
    });
  const own = { ...tree, children: rest(tree.children, book.children, path) };
  return { tree: own, path: follow(own, lineTo(tree, path)) };
}
