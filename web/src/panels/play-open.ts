import { START_FEN, fenAt } from "@/lib/game";
import { text } from "@/lib/i18n";
import { boardOf, state } from "@/lib/state";
import { getDock, leaveTable, nextBoard, openPanel } from "@/workspace/dock";
import { playLayout } from "@/workspace/session";
import { SITE, type Session, type Side } from "./play-rules";
import { type Line, type Start, begin, drop, loadMatches, occupied, onlyLine, sessionOf } from "./play-session";
import type { PanelParams } from "./types";

const today = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join(".");
};

/** `me` is the engine that plays for the user, if one does. */
export const headersOf = (side: Side, opponent: string, event: string, me = text("play.you")) => ({
  Event: event,
  Site: SITE,
  Date: today(),
  Round: "-",
  White: side === "white" ? me : opponent,
  Black: side === "white" ? opponent : me,
});

/** From minutes and seconds added per move, such as "3+2". */
export function clockOf(time: string): Session["clock"] {
  const [minutes, increment] = time.split("+").map(Number);
  if (!minutes) return undefined;
  return { white: minutes * 60_000, black: minutes * 60_000, increment: (increment ?? 0) * 1000 };
}

/** The current board with the moves that lead to its position; missing if it is the usual start. */
export function lineOnBoard(board = state.get().active): Line | undefined {
  const { tree, path } = boardOf(board);
  return fenAt(tree, path) === START_FEN ? undefined : onlyLine(tree, path);
}

/** Where no game goes on, not even one whose board shows something else for the moment. */
const idle = (board: number) => {
  const session = sessionOf(board);
  return !session || !!session.over;
};
const paramsOf = (panel: { params?: object }) => panel.params as PanelParams | undefined;
const playWindows = () => (getDock()?.panels ?? []).filter((p) => paramsOf(p)?.kind === "play");

/**
 * Starts a game in the window for playing. A layout without one gives way to the one for playing, so that the analysis
 * stays as it is. Unsaved games and running ones keep their board.
 */
export async function startGame(start: Omit<Start, "kind" | "headers">, opponent: string, me?: string) {
  await loadMatches();
  if (!playWindows().length) playLayout();
  const free = playWindows().find((p) => idle(paramsOf(p)?.board ?? 1));
  const wanted = free && (paramsOf(free)?.board ?? 1);
  const board = wanted === undefined || occupied(wanted) ? nextBoard() : wanted;
  drop(board);
  begin(board, { ...start, kind: "game", headers: headersOf(start.side, opponent, text(start.rival ? "play.engineEvent" : "play.event"), me) });
  leaveTable();
  if (free) {
    free.api.updateParameters({ ...free.params, board, options: { ...paramsOf(free)?.options, view: "game" } });
    free.api.setActive();
  } else openPanel("play", { board });
  openPanel("board", { board });
}
