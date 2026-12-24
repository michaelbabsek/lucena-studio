import { openGame } from "@/lib/actions";
import { START_FEN } from "@/lib/game";
import { type Board, boardOf, boards } from "@/lib/state";
import { boardPanel, inWorkspace, nextBoard, openPanel } from "@/workspace/dock";
import { openLayout } from "@/workspace/session";

/** Opens a layout and runs `work` once its windows are there. */
export function enter(layout: string, work?: () => void) {
  openLayout(layout);
  if (work) inWorkspace(() => setTimeout(work));
}

/** Board 1 belongs to the windows of the layout. It is only left alone while it has unsaved moves. */
const target = () => (boardOf(1).dirty ? nextBoard() : 1);

export const analyseGame = (source: string, id: number, ply?: number) => enter("analyse", () => void openGame(source, id, { board: target(), ply }));

export const playOut = (fen: string) =>
  enter("practise", () => openPanel("play", { board: 4, options: { fen, side: fen.split(" ")[1] === "b" ? "black" : "white" } }));

const used = (b: Board | undefined) => !!b && (b.tree.children.length > 0 || b.tree.start !== START_FEN);

/** The board the user worked on last, if there is anything on it. */
export function lastBoard(all: Record<number, Board>, active: number): number | undefined {
  if (used(all[active])) return active;
  return Object.keys(all).map(Number).find((id) => used(all[id]));
}

/** Back to the workspace as it was, or to the analysis if the layout does not show this board. */
export function resume(board: number) {
  boards.activate(board);
  inWorkspace(() =>
    setTimeout(() => {
      if (!boardPanel(board)) enter("analyse", () => openPanel("board", { board }));
    }),
  );
}
