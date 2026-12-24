// Actions that several parts of the app offer.
import { nextBoard, openPanel } from "@/workspace/dock";
import { api } from "./api";
import { emptyTree, fenAt, nodeAt, parseGame, toPgn } from "./game";
import { text } from "./i18n";
import { mastersPgn } from "./online";
import { boardOf, boards, notify, state } from "./state";

export const fail = (e: unknown) => notify(text("common.failed", { reason: e instanceof Error ? e.message : String(e) }), true);

/** Opens a stored game (or one of the live Masters database) on a board and shows the workspace. */
export async function openGame(source: string, id: number | string, options: { board?: number; newBoard?: boolean; ply?: number } = {}) {
  try {
    const pgn = source === "masters" ? await mastersPgn(String(id)) : await api.pgn(source, Number(id));
    openPgn(pgn, { ...options, stored: source === "mine" ? Number(id) : undefined });
  } catch (e) {
    fail(e);
  }
}

export function openPgn(pgn: string, options: { board?: number; newBoard?: boolean; ply?: number; stored?: number; flipped?: boolean } = {}) {
  const board = options.board ?? (options.newBoard ? nextBoard() : state.get().active);
  const tree = parseGame(pgn);
  const path = Array.from({ length: options.ply ?? 0 }, () => 0);
  boards.load(board, tree, { stored: options.stored, path: nodeAt(tree, path) ? path : [], flipped: options.flipped });
  openPanel("board", { board });
}

/** Puts a position on a board. */
export function openPosition(fen: string, options: { board?: number; newBoard?: boolean; flipped?: boolean } = {}) {
  const board = options.board ?? (options.newBoard ? nextBoard() : state.get().active);
  boards.load(board, emptyTree(fen), { flipped: options.flipped });
  openPanel("board", { board });
}

export function newGame(board = state.get().active) {
  boards.load(board, emptyTree(), { flipped: false });
}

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
