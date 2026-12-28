// How the windows of a player use the boards: looking up a line or a game never costs the user anything on a board.
import { openGame, openPgn } from "@/lib/actions";
import { START_FEN, type Tree, emptyTree, header } from "@/lib/game";
import { boardOf, boards, state } from "@/lib/state";
import { boardInFront, boardPanel, getDock, inWorkspace, isPlayBoard, newId, nextBoard, openPanel, shownBoards, view } from "@/workspace/dock";
import type { PlayerGame, Side } from "./player-api";
import { movetext, pathTo } from "./player-explorer-logic";
import { whoOf } from "./player-logic";
import type { PanelParams } from "./types";

/**
 * What these windows have put on boards. Such a board is used again for the next line or game, so that ten openings do not
 * leave ten boards. As soon as the user moves or writes something there, its tree is another one and the board is theirs.
 */
const lines = new WeakSet<Tree>();
const games = new WeakSet<Tree>();

const isLine = (board: number) => !boardOf(board).dirty && lines.has(boardOf(board).tree);
const isGame = (board: number) => !boardOf(board).dirty && games.has(boardOf(board).tree);
function isBlank(board: number) {
  const { tree, dirty, stored, origin, book } = boardOf(board);
  const named = ["Event", "White", "Black"].some((name) => header(tree, name));
  return !dirty && stored === undefined && !origin && book === undefined && !tree.children.length && !tree.comment && !named && tree.start === START_FEN;
}

/** The boards that may be used, the active one first. */
function usable(): number[] {
  const shown = shownBoards().filter((b) => !isPlayBoard(b));
  const { active } = state.get();
  return shown.includes(active) ? [active, ...shown.filter((b) => b !== active)] : shown;
}

/** The board that the moves follow: the active one, but no game against an engine. */
export function useFollowed(): number | undefined {
  const active = state.use((s) => s.active);
  const shown = view.use((s) => s.shown).filter((b) => !isPlayBoard(b));
  return shown.includes(active) ? active : shown[0];
}

/** A free board. Without any in the layout it gets a place beside the windows of the player instead of covering it. */
function freeBoard(): number {
  const board = nextBoard();
  boards.clear(board);
  const dock = getDock();
  const beside = dock?.panels.find((p) => !!whoOf(p.params as PanelParams | undefined) && p.api.location.type === "grid");
  if (dock && beside && !shownBoards().length) {
    boardInFront(dock.addPanel({ id: newId("board"), component: "panel", params: { kind: "board", board } satisfies PanelParams, position: { referencePanel: beside, direction: "left" } }));
  }
  return board;
}

/** Brings a board into a layout that has none to follow. */
export function showBoard(side: Side) {
  const board = freeBoard();
  boards.load(board, emptyTree(), { flipped: side === "black" });
  if (!boardPanel(board)) openPanel("board", { board });
}

/**
 * Puts a line on a board, with the player's colour at the bottom. Games and own moves stay where they are: the line takes
 * a board that is empty or only shows an earlier line, and otherwise a new one.
 */
export function openAt(sans: string[], side: Side): void {
  inWorkspace(() => {
    const board = usable().find((b) => isLine(b) || isBlank(b)) ?? freeBoard();
    openPgn(movetext(sans), { board, ply: sans.length, flipped: side === "black" });
    lines.add(boardOf(board).tree);
  });
}

/** Plays a move of the table. On a looked-up line it extends the line, elsewhere it is a move like any other. */
export function playOn(board: number, uci: string) {
  const ours = isLine(board) || isBlank(board);
  if (!boards.play(board, uci) || !ours) return;
  state.set((s) => {
    const now = s.boards[board];
    return now ? { boards: { ...s.boards, [board]: { ...now, dirty: false } } } : {};
  });
  lines.add(boardOf(board).tree);
}

/** A looked-up line is seen from the player's side, also after the other colour was chosen. */
export function turnTo(board: number, side: Side) {
  if (isLine(board) && boardOf(board).flipped !== (side === "black")) boards.flip(board);
}

/** Opens a game seen from the player's side, at the given position or else at its turning point. */
export async function openPlayerGame(game: Pick<PlayerGame, "source" | "id" | "white">, { fen, newBoard }: { fen?: string; newBoard?: boolean } = {}) {
  const all = usable();
  // The line that led to the game stays on its board.
  const again = newBoard ? undefined : all.find(isGame);
  const board = again ?? (newBoard || all[0] === undefined || isLine(all[0]) ? freeBoard() : undefined);
  await openGame(game.source, game.id, { board, ply: fen === undefined ? undefined : 0 });
  const { active } = state.get();
  const opened = boardOf(active);
  if (opened.origin?.source !== game.source || opened.origin.id !== game.id) return;
  games.add(opened.tree);
  if (fen !== undefined) boards.go(active, pathTo(opened.tree, fen));
  if (opened.flipped === game.white) boards.flip(active);
}
