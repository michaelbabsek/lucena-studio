// Actions that several parts of the app offer.
import { isPlayBoard, leaveTable, nextBoard, openPanel, shownBoards } from "@/workspace/dock";
import { analysisLayout } from "@/workspace/session";
import { api } from "./api";
import { LINES, addLine, follow, lineTo, showsLines, withOwn } from "./book";
import type { Book } from "./books";
import { type MoveNode, type Tree, emptyTree, fenAt, header, nodeAt, parseGame, toPgn } from "./game";
import { text } from "./i18n";
import { decisivePly } from "./moment";
import { mastersPgn } from "./online";
import { type Origin, boardOf, boards, notify, openDialog, state } from "./state";

export const fail = (e: unknown) => notify(text("common.failed", { reason: e instanceof Error ? e.message : String(e) }), true);

interface Target {
  board?: number;
  newBoard?: boolean;
}

/**
 * The board that something opens on: the current one. Unsaved moves are never replaced, they keep their board and the
 * new game gets another one. A game against an engine is left alone as well.
 */
function targetBoard({ board, newBoard }: Target): number {
  if (board === undefined && !shownBoards().some((b) => !isPlayBoard(b))) analysisLayout();
  let wanted = board ?? state.get().active;
  if (board === undefined && isPlayBoard(wanted)) wanted = shownBoards().find((b) => !isPlayBoard(b)) ?? wanted;
  if (newBoard) return nextBoard();
  if (!boardOf(wanted).dirty) return wanted;
  notify(text("common.keptBoard"));
  return nextBoard();
}

function show(tree: Tree, target: Target, options: Parameters<typeof boards.load>[2]) {
  const board = targetBoard(target);
  boards.load(board, tree, options);
  leaveTable();
  openPanel("board", { board });
}

/**
 * Opens a stored game (or one of the live Masters database). Without `ply` it opens at its turning point.
 */
export async function openGame(source: string, id: number | string, { ply, ...target }: Target & { ply?: number } = {}) {
  try {
    const pgn = source === "masters" ? await mastersPgn(String(id)) : await api.pgn(source, Number(id));
    const tree = parseGame(pgn);
    openPgn(pgn, {
      ...target,
      ply: ply ?? decisivePly(tree, pgn),
      stored: source === "mine" ? Number(id) : undefined,
      origin: source === "masters" ? undefined : { source, id: Number(id) },
      flipped: false,
    });
  } catch (e) {
    fail(e);
  }
}

export function openPgn(pgn: string, { ply = 0, stored, origin, flipped, ...target }: Target & { ply?: number; stored?: number; origin?: Origin; flipped?: boolean } = {}) {
  const tree = parseGame(pgn);
  const path = Array.from({ length: ply }, () => 0);
  show(tree, target, { stored, origin, path: nodeAt(tree, path) ? path : [], flipped });
}

/**
 * Goes to a line of a repertoire. The board gets the whole repertoire, so that playing through the moves follows it. Own
 * moves that are not saved stay on their board; only a board of the same repertoire, or one that has nothing but own
 * moves, shows both.
 */
export function openLine(line: readonly MoveNode[], book: Book, board = state.get().active) {
  const now = boardOf(board);
  const flipped = book.side === "black";
  const usable = !isPlayBoard(board) && shownBoards().includes(board);
  const own = now.book === undefined && !header(now.tree, "Event");
  if (usable && now.dirty && now.stored === undefined && showsLines(now.tree) && (own || now.book === book.id)) {
    const both = addLine(withOwn(book.tree, now.tree), line);
    state.set((s) => ({ boards: { ...s.boards, [board]: { ...now, tree: both.tree, path: both.path, book: book.id, flipped } } }));
    boards.activate(board);
    return;
  }
  show({ ...book.tree, headers: { Event: LINES } }, usable ? { board } : {}, { path: follow(book.tree, line), flipped, book: book.id });
}

/** After another repertoire was chosen beside this board. A game stays, so that it can be compared with several. */
export function fitBoard(board: number, book: Book) {
  const { tree, path, book: shown, stored } = boardOf(board);
  if (stored === undefined && showsLines(tree) && shown !== book.id) openLine(lineTo(tree, path), book, board);
}

/** Puts a position on a board. */
export const openPosition = (fen: string, { flipped, ...target }: Target & { flipped?: boolean } = {}) => show(emptyTree(fen), target, { flipped });

/** Names, date and all other headers of the game on the current board. A game that is not stored gets them when it is saved. */
export function editBoard() {
  const { active } = state.get();
  const { stored } = boardOf(active);
  openDialog(stored === undefined ? { type: "save", board: active } : { type: "edit", id: stored });
}

export const newGame = () => show(emptyTree(), {}, { flipped: false });

export function download(name: string, content: Blob | string) {
  const url = URL.createObjectURL(typeof content === "string" ? new Blob([content], { type: "application/x-chess-pgn" }) : content);
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function copy(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    notify(text("common.copied"));
  } catch (e) {
    fail(e);
  }
}
export const copyFen = (board: number) => copy(fenAt(boardOf(board).tree, boardOf(board).path));
export const copyPgn = (board: number) => copy(toPgn(boardOf(board).tree));
