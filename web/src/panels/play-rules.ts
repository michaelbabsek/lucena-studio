// Rules of a game against the computer: pure functions, no windows and no engine.
import { makeFen, parseFen } from "chessops/fen";
import type { Chance, Line } from "@/lib/engine";
import { type MoveNode, type Path, type Tree, fenAt, nodeAt, nodesAlong, position } from "@/lib/game";
import type { Goal } from "./play-endgames";

export type Side = "white" | "black";
export type Result = "1-0" | "0-1" | "1/2-1/2";
export type Reason = "mate" | "stalemate" | "material" | "repetition" | "fifty" | "resigned" | "time" | "technique" | "held";
export interface Over {
  result: Result;
  reason: Reason;
}

/** The "Site" of games against the computer; the save dialog knows them by it. */
export const SITE = "Lucena Studio";
/** Also those from the time when the program was called Lucena Trainer. */
export const isOwnSite = (site: string | undefined) => site === SITE || site === "Lucena Trainer";

/** One game per board. The moves are stored themselves, so that the board may be used for something else in between. */
export interface Session {
  kind: "game" | "endgame";
  side: Side;
  engine: string;
  /** Rating of an opponent whose strength can be chosen. */
  elo?: number;
  /** Another engine that plays `side`. The user then only watches. */
  rival?: { engine: string; elo?: number };
  headers: Record<string, string>;
  start: string;
  /** From the start of the tree, including what had been played before the game began. */
  moves: string[];
  /** Number of `moves` played before the game began. */
  from: number;
  clock?: { white: number; black: number; increment: number };
  /** Time left after each of `moves`, as far as it is known. */
  times?: (number | null)[];
  over?: Over;
  /** Id of a position in the endgame school or of an own one. */
  endgame?: string;
  /** Unknown until the engine has judged a position that came without a goal. */
  goal?: Goal | "none";
  /** The last move spoiled the goal; the opponent waits for a decision. */
  slip?: { san: string; number: number };
  slips: number;
  /** The user went on after a slip, so there is nothing left to guard. */
  given?: boolean;
  helped?: boolean;
}

export const other = (side: Side): Side => (side === "white" ? "black" : "white");
export const turnOf = (fen: string): Side => (fen.split(" ")[1] === "b" ? "black" : "white");
export const wins = (side: Side): Result => (side === "white" ? "1-0" : "0-1");
export const normal = (fen: string) => makeFen(parseFen(fen.trim()).unwrap());

/** Where the game stands in the tree, or null if the board shows something else by now. */
export function locate(tree: Tree, session: Pick<Session, "start" | "moves">): Path | null {
  if (tree.start !== session.start) return null;
  const path: number[] = [];
  let list: MoveNode[] = tree.children;
  for (const uci of session.moves) {
    const i = list.findIndex((n) => n.uci === uci);
    if (i < 0) return null;
    path.push(i);
    list = list[i]?.children ?? [];
  }
  return path;
}

export type View =
  | { at: "gone" }
  /** The board shows the current position of the game. */
  | { at: "tip"; tip: Path }
  /** The user has made his move; with `instead` it replaces the move that spoiled the goal. */
  | { at: "moved"; tip: Path; uci: string; instead: boolean }
  /** The user looks at another position. The game waits. */
  | { at: "away"; tip: Path };

const startsWith = (path: Path, head: Path) => head.length <= path.length && head.every((n, i) => path[i] === n);

export function look(session: Session, board: { tree: Tree; path: Path }): View {
  const { tree, path } = board;
  const tip = locate(tree, session);
  if (!tip) return { at: "gone" };
  if (tip.length === path.length && startsWith(path, tip)) return { at: "tip", tip };
  if (session.over || session.rival) return { at: "away", tip };
  if (session.slip && startsWith(path, tip)) return { at: "away", tip };
  const base = session.slip ? tip.slice(0, -1) : tip;
  if (path.length > base.length && startsWith(path, base) && turnOf(fenAt(tree, base)) === session.side) {
    const uci = nodeAt(tree, path.slice(0, base.length + 1))?.uci;
    if (uci) return { at: "moved", tip: base, uci, instead: !!session.slip };
  }
  return { at: "away", tip };
}

const placement = (fen: string) => fen.split(" ").slice(0, 4).join(" ");

/** The end of the game by the rules. Draws by repetition and the 50-move rule count without a claim. */
export function ending(tree: Tree, path: Path): Over | null {
  const fens = [tree.start, ...nodesAlong(tree, path).map((n) => n.fen)];
  const fen = fens.at(-1) ?? tree.start;
  const pos = position(fen);
  if (pos.isCheckmate()) return { result: wins(other(pos.turn)), reason: "mate" };
  const draw = (reason: Reason): Over => ({ result: "1/2-1/2", reason });
  if (pos.isStalemate()) return draw("stalemate");
  if (pos.isInsufficientMaterial()) return draw("material");
  if (fens.filter((f) => placement(f) === placement(fen)).length >= 3) return draw("repetition");
  if (pos.halfmoves >= 100) return draw("fifty");
  return null;
}

/** Running out of time only loses if the opponent could still give mate. */
export function flagged(fen: string, side: Side): Over {
  return position(fen).hasInsufficientMaterial(other(side)) ? { result: "1/2-1/2", reason: "material" } : { result: wins(other(side)), reason: "time" };
}

/** A lone king against a queen or a rook: from here on every player knows the way. */
export function isTechnique(fen: string, side: Side): boolean {
  const { board } = position(fen);
  return board[other(side)].size() === 1 && board[side].intersects(board.queen.union(board.rook));
}

/** Mating with minor pieces takes long, and scores say little on the way: only losing a piece spoils it. */
export const isMating = (fen: string, side: Side) => position(fen).board[other(side)].size() === 1 && !position(fen).hasInsufficientMaterial(side);

/** Own moves after which a draw counts as held. */
export const HOLD = 15;

/** Whether an exercise has reached its goal. Asked when it is the user's turn again. */
export function goalReached(session: Session, fen: string): Over | null {
  if (session.kind !== "endgame" || session.given || turnOf(fen) !== session.side) return null;
  if (session.goal === "win" && isTechnique(fen, session.side) && !isTechnique(session.start, session.side)) return { result: wins(session.side), reason: "technique" };
  if (session.goal === "draw" && session.moves.length - session.from >= 2 * HOLD) return { result: "1/2-1/2", reason: "held" };
  return null;
}

export function succeeded(session: Session): boolean {
  if (!session.over || session.given) return false;
  if (session.over.result === wins(session.side)) return true;
  return session.goal === "draw" && session.over.result === "1/2-1/2";
}

/** Engine score in centipawns for `side`; mates lie far outside. */
export const scoreFor = (side: Side, line: Pick<Line, "cp" | "mate">) =>
  (side === "white" ? 1 : -1) * (line.mate !== null ? Math.sign(line.mate) * (100_000 - Math.abs(line.mate)) : (line.cp ?? 0));

export function goalFrom(score: number): Goal | "none" {
  if (score >= 250) return "win";
  return score > -200 ? "draw" : "none";
}

/** The limits leave room for scores that waver without the result having changed (fortresses, long wins). */
export const spoiled = (goal: Session["goal"], score: number) => (goal === "win" ? score < 130 : goal === "draw" ? score < -270 : false);

/** Plays like a person of that rating: by probability, but without the moves hardly anyone makes. */
export function pickHuman(chances: Chance[], random = Math.random()): string | undefined {
  const best = Math.max(...chances.map((c) => c.percent));
  return weighted(
    chances.filter((c) => c.percent >= Math.max(2, best * 0.08) || c.percent === best).map((c) => [c.uci, c.percent]),
    random,
  );
}

/** Among moves of nearly the same value, so that a shallow Stockfish does not play the same game every time. */
export function pickLine(lines: Line[], side: Side, random = Math.random(), margin = 18): string | undefined {
  const scored = lines.flatMap((l) => (l.pv[0] ? [{ uci: l.pv[0], score: scoreFor(side, l) }] : []));
  const best = Math.max(...scored.map((s) => s.score));
  return weighted(
    scored.filter((s) => best - s.score <= margin).map((s) => [s.uci, 1]),
    random,
  );
}

function weighted(options: [string, number][], random: number): string | undefined {
  let rest = random * options.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [value, weight] of options) if ((rest -= weight) < 0) return value;
  return options.at(-1)?.[0];
}

/** Milliseconds until the opponent moves: obvious replies come fast, and the clock sets the pace. */
export function thinkingTime(options: { legal: number; recapture: boolean; ply: number; remaining?: number }, random = Math.random()): number {
  const pace = options.remaining === undefined ? 1100 : Math.min(3500, options.remaining / 45);
  const share = options.legal <= 1 || options.recapture ? 0.4 : options.ply < 10 ? 0.6 : 1;
  return Math.round(Math.max(250, pace * share * (0.6 + 0.9 * random)));
}
