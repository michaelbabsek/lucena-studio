// Actions that several parts of the app offer.
import { isPlayBoard, leaveTable, nextBoard, openPanel, shownBoards } from "@/workspace/dock";
import { analysisLayout } from "@/workspace/session";
import { api } from "./api";
import { type Tree, emptyTree, fenAt, nodeAt, parseGame, toPgn } from "./game";
import { text } from "./i18n";
import { me, mySide } from "./me";
import { decisivePly } from "./moment";
import { mastersPgn } from "./online";
import { type Origin, boardOf, boards, notify, state } from "./state";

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
 * Opens a stored game (or one of the live Masters database). Without `ply` it opens at its turning point, and the user's
 * own games are seen from the user's side.
 */
export async function openGame(source: string, id: number | string, { ply, ...target }: Target & { ply?: number } = {}) {
  try {
    const pgn = source === "masters" ? await mastersPgn(String(id)) : await api.pgn(source, Number(id));
    const tree = parseGame(pgn);
    const side = source === "mine" ? mySide({ white: tree.headers.White ?? "", black: tree.headers.Black ?? "" }, me.get().names) : null;
    openPgn(pgn, {
      ...target,
      ply: ply ?? decisivePly(tree, pgn),
      stored: source === "mine" ? Number(id) : undefined,
      origin: source === "masters" ? undefined : { source, id: Number(id) },
      flipped: side ? side === "black" : false,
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

/** Puts a position on a board. */
export const openPosition = (fen: string, { flipped, ...target }: Target & { flipped?: boolean } = {}) => show(emptyTree(fen), target, { flipped });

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
