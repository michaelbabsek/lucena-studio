// Game tree with variations. All functions are pure and return new trees, so React can compare by identity.
import { chessgroundDests, chessgroundMove } from "chessops/compat";
import { Chess, type Position } from "chessops/chess";
import { INITIAL_FEN, makeFen, parseFen } from "chessops/fen";
import { ChildNode, type Game as PgnGame, type Node as PgnNode, type PgnNodeData, defaultGame, makePgn, parsePgn } from "chessops/pgn";
import { makeSanAndPlay, parseSan } from "chessops/san";
import { makeUci, parseUci } from "chessops/util";
import type { SquareName } from "chessops/types";

export interface MoveNode {
  san: string;
  uci: string;
  fen: string;
  nags: number[];
  before: string;
  comment: string;
  /** Commands like "[%clk 0:10:00]" from the comments after and before the move. Written back unchanged; `clock.ts` reads the times. */
  commands?: string;
  commandsBefore?: string;
  children: MoveNode[];
}

export interface Tree {
  start: string;
  headers: Record<string, string>;
  comment: string;
  commands?: string;
  children: MoveNode[];
}

/** Child indexes from the root; `[]` is the start position, zeros are the main line. */
export type Path = readonly number[];

export const START_FEN = INITIAL_FEN;

export const emptyTree = (start = INITIAL_FEN): Tree => ({ start, headers: {}, comment: "", children: [] });

export function position(fen: string): Position {
  return Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
}

export function isLegalFen(fen: string): boolean {
  const setup = parseFen(fen.trim());
  return setup.isOk && Chess.fromSetup(setup.value).isOk;
}

const COMMAND = /\[%[^\]]*\]/g;

const joinComments = (list?: string[]) =>
  (list ?? [])
    .map((c) => c.replace(COMMAND, "").trim())
    .filter(Boolean)
    .join(" ");

/** The commands in the comments under the given name, or nothing. */
function commandsOf<K extends string>(name: K, list?: string[]): { [P in K]?: string } {
  const found = (list ?? []).flatMap((c) => c.match(COMMAND) ?? []).join(" ");
  return found ? ({ [name]: found } as { [P in K]?: string }) : {};
}

const writeComment = (commands: string | undefined, text: string) => {
  const comment = [commands, text].filter(Boolean).join(" ");
  return comment ? [comment] : [];
};

export function parseGame(pgn: string): Tree {
  const game = parsePgn(pgn)[0];
  return game ? treeOf(game) : emptyTree();
}

/** All games of a PGN, for example the chapters of a study. */
export const parseGames = (pgn: string): Tree[] => parsePgn(pgn).map(treeOf);

/** How many moves the text has, readable or not. */
export const countWritten = (pgn: string): number => {
  const count = (node: PgnNode<PgnNodeData>): number => node.children.reduce((sum, child) => sum + 1 + count(child), 0);
  return parsePgn(pgn).reduce((sum, game) => sum + count(game.moves), 0) + (withoutText(pgn).match(FOREIGN)?.length ?? 0);
};
/** Moves with the letters of German pieces (Springer, Läufer, Turm, Dame), which the parser skips without a word. */
const FOREIGN = /(?<![A-Za-z])[SLTD][a-h]?[1-8]?x?[a-h][1-8]/g;
const withoutText = (pgn: string) => pgn.replace(/^\[.*\]\s*$/gm, "").replace(/\{[^}]*\}/g, "").replace(/;.*$/gm, "");

function treeOf(game: PgnGame<PgnNodeData>): Tree {
  const headers = Object.fromEntries(game.headers);
  const wanted = headers.FEN;
  const start = wanted && isLegalFen(wanted) ? makeFen(parseFen(wanted).unwrap()) : INITIAL_FEN;
  const convert = (node: PgnNode<PgnNodeData>, pos: Position): MoveNode[] =>
    node.children.flatMap((child) => {
      const move = parseSan(pos, child.data.san);
      if (!move) return [];
      const after = pos.clone();
      const san = makeSanAndPlay(after, move);
      return [
        {
          san,
          uci: standardUci(pos, move),
          fen: makeFen(after.toSetup()),
          nags: child.data.nags ?? [],
          before: joinComments(child.data.startingComments),
          comment: joinComments(child.data.comments),
          ...commandsOf("commands", child.data.comments),
          ...commandsOf("commandsBefore", child.data.startingComments),
          children: convert(child, after),
        },
      ];
    });
  return { start, headers, comment: joinComments(game.comments), ...commandsOf("commands", game.comments), children: convert(game.moves, position(start)) };
}

/** Castling as king move (e1g1); chessops itself uses "king takes rook". */
function standardUci(pos: Position, move: NonNullable<ReturnType<typeof parseUci>>): string {
  if ("from" in move && pos.board.king.has(move.from) && pos.board[pos.turn].has(move.to)) {
    const [from, to] = [makeUci(move).slice(0, 2), makeUci(move).slice(2, 4)];
    return from + (to > from ? "g" : "c") + from[1];
  }
  return makeUci(move);
}

export function toPgn(tree: Tree): string {
  const game: PgnGame<PgnNodeData> = defaultGame();
  for (const [name, value] of Object.entries(tree.headers)) game.headers.set(name, value);
  if (tree.start !== INITIAL_FEN) {
    game.headers.set("SetUp", "1");
    game.headers.set("FEN", tree.start);
  }
  game.comments = writeComment(tree.commands, tree.comment);
  const convert = (from: MoveNode[], to: PgnNode<PgnNodeData>) => {
    for (const n of from) {
      const child = new ChildNode<PgnNodeData>({
        san: n.san,
        nags: n.nags,
        comments: writeComment(n.commands, n.comment),
        startingComments: writeComment(n.commandsBefore, n.before),
      });
      to.children.push(child);
      convert(n.children, child);
    }
  };
  convert(tree.children, game.moves);
  return makePgn(game);
}

export function nodeAt(tree: Tree, path: Path): MoveNode | undefined {
  let list = tree.children;
  let node: MoveNode | undefined;
  for (const i of path) {
    node = list[i];
    if (!node) return undefined;
    list = node.children;
  }
  return node;
}

export const fenAt = (tree: Tree, path: Path) => nodeAt(tree, path)?.fen ?? tree.start;

export function nodesAlong(tree: Tree, path: Path): MoveNode[] {
  return path.map((_, i) => nodeAt(tree, path.slice(0, i + 1))).filter((n) => n !== undefined);
}

const childrenAt = (tree: Tree, path: Path) => (path.length ? (nodeAt(tree, path)?.children ?? []) : tree.children);

/** Replaces the children below `path`, copying only the nodes on the way. */
function withChildren(tree: Tree, path: Path, change: (list: MoveNode[]) => MoveNode[]): Tree {
  const update = (list: MoveNode[], rest: Path): MoveNode[] => {
    const [head, ...tail] = rest;
    if (head === undefined) return change(list);
    return list.map((n, i) => (i === head ? { ...n, children: update(n.children, tail) } : n));
  };
  return { ...tree, children: update(tree.children, path) };
}

export function updateNode(tree: Tree, path: Path, change: Partial<Pick<MoveNode, "comment" | "nags" | "commands">>): Tree {
  const last = path.at(-1);
  if (last === undefined) return change.comment === undefined ? tree : { ...tree, comment: change.comment };
  return withChildren(tree, path.slice(0, -1), (list) => list.map((n, i) => (i === last ? { ...n, ...change } : n)));
}

/** Plays a move at `path`. Known moves are followed, new ones become a variation. Returns null if illegal. */
export function play(tree: Tree, path: Path, uci: string): { tree: Tree; path: Path } | null {
  const pos = position(fenAt(tree, path));
  const parsed = parseUci(uci);
  if (!parsed) return null;
  // Chessground and engines send castling as e1g1, chessops expects the rook square.
  const move = castling(pos, uci) ?? parsed;
  if (!pos.isLegal(move)) return null;
  const plain = standardUci(pos, move);
  const siblings = childrenAt(tree, path);
  const known = siblings.findIndex((n) => n.uci === plain);
  if (known >= 0) return { tree, path: [...path, known] };
  const after = pos.clone();
  const san = makeSanAndPlay(after, move);
  const node: MoveNode = { san, uci: plain, fen: makeFen(after.toSetup()), nags: [], before: "", comment: "", children: [] };
  return { tree: withChildren(tree, path, (list) => [...list, node]), path: [...path, siblings.length] };
}

function castling(pos: Position, uci: string) {
  const rook = { e1g1: "h1", e1c1: "a1", e8g8: "h8", e8c8: "a8" }[uci];
  const move = rook ? parseUci(uci.slice(0, 2) + rook) : undefined;
  return move && "from" in move && pos.board.king.has(move.from) && pos.isLegal(move) ? move : undefined;
}

export function remove(tree: Tree, path: Path): { tree: Tree; path: Path } {
  const last = path.at(-1);
  if (last === undefined) return { tree, path };
  const parent = path.slice(0, -1);
  return { tree: withChildren(tree, parent, (list) => list.filter((_, i) => i !== last)), path: parent };
}

/** Moves the variation containing `path` one step up. */
export function promote(tree: Tree, path: Path): { tree: Tree; path: Path } {
  const depth = path.findLastIndex((i) => i > 0);
  if (depth < 0) return { tree, path };
  const index = path[depth] as number;
  const swap = (list: MoveNode[]) => {
    const copy = [...list];
    const [node] = copy.splice(index, 1);
    if (node) copy.splice(index - 1, 0, node);
    return copy;
  };
  return { tree: withChildren(tree, path.slice(0, depth), swap), path: path.with(depth, index - 1) };
}

export function mainlineEnd(tree: Tree, path: Path): Path {
  const out = [...path];
  while (childrenAt(tree, out).length) out.push(0);
  return out;
}

export function countPlies(tree: Tree): number {
  return mainlineEnd(tree, []).length;
}

/** What the board needs to know about a position. */
export function boardInfo(fen: string) {
  const pos = position(fen);
  return { turn: pos.turn, check: pos.isCheck(), dests: chessgroundDests(pos) as Map<SquareName, SquareName[]>, over: pos.isEnd() };
}

export const moveSquares = (uci: string): SquareName[] => {
  const move = parseUci(uci);
  return move ? chessgroundMove(move) : [];
};

export function needsPromotion(fen: string, from: string, to: string): boolean {
  const pos = position(fen);
  const move = parseUci(from + to);
  return !!move && "from" in move && pos.board.pawn.has(move.from) && (to[1] === "8" || to[1] === "1");
}

/** SAN for a line of UCI moves, with move numbers, stopping at the first illegal move. */
export function describeLine(fen: string, line: string[], max = 12): { label: string; san: string; uci: string }[] {
  const pos = position(fen);
  const out: { label: string; san: string; uci: string }[] = [];
  for (const uci of line.slice(0, max)) {
    const move = castling(pos, uci) ?? parseUci(uci);
    if (!move || !pos.isLegal(move)) break;
    const label = pos.turn === "white" ? `${pos.fullmoves}.` : out.length === 0 ? `${pos.fullmoves}…` : "";
    out.push({ label, san: makeSanAndPlay(pos, move), uci });
  }
  return out;
}

export const NAGS: Record<number, string> = { 1: "!", 2: "?", 3: "!!", 4: "??", 5: "!?", 6: "?!" };

const LOSSY = new Set(["?", "????.??.??"]);
export const header = (tree: Tree, name: string) => {
  const value = tree.headers[name] ?? "";
  return LOSSY.has(value) ? "" : value;
};
