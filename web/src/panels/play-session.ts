// Running games, one per board, and what happens in them. Kept on the backend, independent of windows and layouts.
import { useEffect } from "react";
import { api } from "@/lib/api";
import { withClock } from "@/lib/clock";
import { type Path, type Tree, emptyTree, fenAt, nodeAt, play, promote, updateNode } from "@/lib/game";
import { type Board, boardOf, boards, state } from "@/lib/state";
import { createStore } from "@/lib/store";
import { modernise } from "@/lib/strength";
import type { Endgame } from "./play-endgames";
import { type Over, type Result, type Session, type Side, ending, flagged, goalReached, look, other, succeeded, turnOf, wins } from "./play-rules";

export interface Progress {
  tries: number;
  solved: boolean;
  /** Solved without a slip, a hint or taking back. */
  clean: boolean;
}
export type OwnEndgame = Omit<Endgame, "group"> & { name: string };

/** An engine as it was chosen. */
export interface Choice {
  engine?: string;
  /** The strength of Maia, also while another engine is chosen. */
  elo?: number;
}

/** What was chosen last for a game: the opponent, and both sides of a game between two engines. */
export interface Setup extends Choice {
  white?: Choice;
  black?: Choice;
  color?: Side | "random";
  time?: string;
}

export interface Line {
  tree: Tree;
  path: Path;
}

interface Store {
  loaded: boolean;
  games: Record<number, Session>;
  progress: Record<string, Progress>;
  own: OwnEndgame[];
  setup: Setup;
}

export const matches = createStore<Store>({ loaded: false, games: {}, progress: {}, own: [], setup: {} });
export const sessionOf = (board: number) => matches.get().games[board];

let loading: Promise<void> | undefined;
export function loadMatches(): Promise<void> {
  return (loading ??= Promise.all([api.setting<Store["games"]>("play"), api.setting<Pick<Store, "progress" | "own">>("endgames"), api.setting<Setup>("play-setup")]).then(
    ([games, school, setup]) => matches.set((s) => ({ loaded: true, games: { ...modernise(games), ...s.games }, progress: school?.progress ?? {}, own: school?.own ?? [], setup: { ...setup, ...s.setup } })),
    (e: unknown) => {
      loading = undefined;
      throw e;
    },
  ));
}

/** Whose game goes on here: the user's own, or one between two engines. */
function useRunning(board: number | undefined): "own" | "engines" | undefined {
  useEffect(() => {
    // The window of the game reports an error.
    if (board !== undefined) loadMatches().catch(() => {});
  }, [board]);
  const session = matches.use((s) => (board === undefined ? undefined : s.games[board]));
  return state.use((s) => {
    const shown = board === undefined ? undefined : s.boards[board];
    return session && !session.over && shown && look(session, shown).at !== "gone" ? (session.rival ? "engines" : "own") : undefined;
  });
}
/** Whether the user plays here. Then no window may say how the game stands or what to play. */
export const usePlaying = (board: number | undefined) => useRunning(board) === "own";
/** Whether two engines play here. Then nobody else moves the pieces. */
export const useWatching = (board: number | undefined) => useRunning(board) === "engines";

const timers: Record<string, ReturnType<typeof setTimeout>> = {};
function save(key: "play" | "endgames" | "play-setup") {
  if (!matches.get().loaded) return;
  clearTimeout(timers[key]);
  timers[key] = setTimeout(() => {
    const { games, progress, own, setup } = matches.get();
    // A lost connection is reported by the workspace, which saves at the same moments.
    api.saveSetting(key, key === "play" ? games : key === "play-setup" ? setup : { progress, own }).catch(() => {});
  }, 400);
}

/** The choices that lead to such a game again, apart from the colour. */
export function setupOf({ engine, elo, rival, clock, headers }: Pick<Session, "engine" | "elo" | "rival" | "clock" | "headers">): Setup {
  // A strength that does not matter for this engine stays as it was.
  const choice = (c: { engine: string; elo?: number }): Choice => ({ engine: c.engine, ...(c.elo !== undefined && { elo: c.elo }) });
  // The clock has run down, but the headers have the time in seconds.
  const [seconds, increment] = (headers.TimeControl ?? "").split("+").map(Number);
  const time = clock && seconds ? `${seconds / 60}+${increment ?? 0}` : "";
  return rival ? { white: choice(rival), black: choice({ engine, elo }), time } : { ...choice({ engine, elo }), time };
}

export function saveSetup(change: Setup) {
  matches.set((s) => ({ setup: { ...s.setup, ...change } }));
  save("play-setup");
}

function change(board: number, update: Partial<Session>) {
  const old = sessionOf(board);
  if (!old) return;
  matches.set((s) => ({ games: { ...s.games, [board]: { ...old, ...update } } }));
  save("play");
}

export function drop(board: number) {
  const session = sessionOf(board);
  // Nobody needs to save an exercise before the next one takes its place.
  if (session?.kind === "endgame" && look(session, boardOf(board)).at !== "gone") setBoard(board, { dirty: false });
  matches.set((s) => {
    const { [board]: _, ...games } = s.games;
    return { games };
  });
  started.delete(board);
  save("play");
}

const setBoard = (id: number, update: Partial<Board>) => state.set((s) => ({ boards: { ...s.boards, [id]: { ...boardOf(id), ...update } } }));

/** Only the moves that lead to `path`, without the rest of the game they come from. */
export function onlyLine(tree: Tree, path: Path): Line {
  let line: Line = { tree: emptyTree(tree.start), path: [] };
  path.forEach((_, i) => {
    const uci = nodeAt(tree, path.slice(0, i + 1))?.uci;
    line = (uci && play(line.tree, line.path, uci)) || line;
  });
  return line;
}

export interface Start extends Pick<Session, "kind" | "side" | "engine" | "elo" | "rival" | "clock" | "endgame" | "goal" | "headers"> {
  line: Line;
}

/** Whether starting here would overwrite something the user has not saved. */
export function occupied(board: number): boolean {
  const b = boardOf(board);
  if (!b.dirty || !b.tree.children.length) return false;
  const session = sessionOf(board);
  return !(session?.kind === "endgame" && look(session, b).at !== "gone");
}

export function begin(board: number, { line, ...start }: Start) {
  const { clock } = start;
  const control = clock && { TimeControl: `${clock.white / 1000}+${clock.increment / 1000}` };
  const rest = { ...start, headers: { ...start.headers, ...control } };
  const moves = line.path.map((_, i) => nodeAt(line.tree, line.path.slice(0, i + 1))?.uci ?? "");
  const tree = { ...line.tree, headers: { ...rest.headers, Result: "*" } };
  boards.load(board, tree, { path: line.path, flipped: rest.side === "black" });
  matches.set((s) => ({ games: { ...s.games, [board]: { ...rest, start: tree.start, moves, from: moves.length, slips: 0 } } }));
  started.delete(board);
  if (rest.endgame) record(rest.endgame, (p) => ({ ...p, tries: p.tries + 1 }));
  save("play");
  const over = ending(tree, line.path);
  if (over) finish(board, over);
}

function record(id: string, update: (p: Progress) => Progress) {
  matches.set((s) => ({ progress: { ...s.progress, [id]: update(s.progress[id] ?? { tries: 0, solved: false, clean: false }) } }));
  save("endgames");
}

export function setOwn(update: (own: OwnEndgame[]) => OwnEndgame[]) {
  matches.set((s) => ({ own: update(s.own) }));
  save("endgames");
}

const setResult = (board: number, result: Result | "*") => {
  const { tree } = boardOf(board);
  setBoard(board, { tree: { ...tree, headers: { ...tree.headers, Result: result } }, dirty: true });
};

export function finish(board: number, over: Over) {
  const session = sessionOf(board);
  if (!session || session.over) return;
  pauseClock(board);
  change(board, { over });
  if (look(session, boardOf(board)).at !== "gone") setResult(board, over.result);
  const done = sessionOf(board);
  if (done?.endgame && succeeded(done)) record(done.endgame, (p) => ({ ...p, solved: true, clean: p.clean || (!done.slips && !done.helped) }));
}

/** Adds a move that is already on the board. */
function advance(board: number, session: Session, moves: string[], path: Path, extra: Partial<Session> = {}) {
  const { tree } = boardOf(board);
  const fen = fenAt(tree, path);
  const side = other(turnOf(fen));
  const clock = charge(board, session, side);
  const times = clock && [...moves.slice(0, -1).map((_, i) => session.times?.[i] ?? null), clock[side]];
  change(board, { ...extra, moves, clock, times });
  // The time belongs to the move, so that it can be seen later and is saved with the game.
  if (clock) setBoard(board, { tree: updateNode(tree, path, { commands: withClock(nodeAt(tree, path)?.commands, clock[side]) }) });
  const over = ending(tree, path) ?? goalReached({ ...session, ...extra, moves }, fen);
  if (over) finish(board, over);
}

/** Takes over the user's move if he has made one on the board. */
export function followBoard(board: number) {
  const session = sessionOf(board);
  if (!session) return;
  const view = look(session, boardOf(board));
  if (view.at !== "moved") return;
  const { tree, path } = boardOf(board);
  const length = view.tip.length + 1;
  if (view.instead) {
    // The better move takes the place of the one that spoiled the goal, which stays as a variation.
    const now = promote(tree, path.slice(0, length));
    setBoard(board, { ...now, dirty: true });
    advance(board, session, [...session.moves.slice(0, -1), view.uci], now.path, { slip: undefined, slips: session.slips + 1 });
  } else advance(board, session, [...session.moves, view.uci], path.slice(0, length));
}

/** Plays the opponent's move, but only if the board still shows the position it was chosen for. */
export function reply(board: number, fen: string, uci: string): boolean {
  const session = sessionOf(board);
  if (!session || session.over || session.slip) return false;
  const now = boardOf(board);
  const view = look(session, now);
  if (session.rival) {
    // The engines go on while the user looks at earlier moves.
    if (view.at === "gone" || fenAt(now.tree, view.tip) !== fen) return false;
    const next = play(now.tree, view.tip, uci);
    if (!next) return false;
    setBoard(board, { tree: next.tree, path: view.at === "tip" ? next.path : now.path, dirty: true });
    advance(board, session, [...session.moves, nodeAt(next.tree, next.path)?.uci ?? uci], next.path);
    return true;
  }
  if (view.at !== "tip" || fenAt(now.tree, view.tip) !== fen || turnOf(fen) === session.side) return false;
  if (!boards.play(board, uci)) return false;
  const { tree, path } = boardOf(board);
  advance(board, session, [...session.moves, nodeAt(tree, path)?.uci ?? uci], path);
  return true;
}

export function markSlip(board: number) {
  const session = sessionOf(board);
  const { tree, path } = boardOf(board);
  const node = nodeAt(tree, path);
  if (!session || !node) return;
  boards.annotate(board, { nags: [...node.nags.filter((n) => n > 6), 2] });
  change(board, { slip: { san: node.san, number: moveNumber(node.fen) } });
}

/** Full move number of the move that led to `fen`. */
export const moveNumber = (fen: string) => Number(fen.split(" ")[5]) - (turnOf(fen) === "white" ? 1 : 0);

export const setGoal = (board: number, goal: Session["goal"]) => change(board, { goal });
export const goOn = (board: number) => change(board, { slip: undefined, given: true, slips: (sessionOf(board)?.slips ?? 0) + 1 });
export const markHelped = (board: number) => change(board, { helped: true });

/** Plies that disappear when a move is taken back: the user's last move and the answer to it. */
export function plies(session: Session, fen: string): number {
  const count = turnOf(fen) === session.side ? 2 : 1;
  return session.moves.length - session.from >= count ? count : 0;
}

export function takeBack(board: number) {
  const session = sessionOf(board);
  const now = boardOf(board);
  if (!session) return;
  const view = look(session, now);
  if (view.at === "gone" || view.at === "moved") return;
  const count = plies(session, fenAt(now.tree, view.tip));
  if (!count) return;
  boards.go(board, view.tip.slice(0, view.tip.length - count + 1));
  boards.remove(board);
  change(board, { moves: session.moves.slice(0, -count), over: undefined, slip: undefined, helped: true, slips: session.slips + (session.slip ? 1 : 0) });
  if (session.over) setResult(board, "*");
}

export const showTip = (board: number) => {
  const session = sessionOf(board);
  const view = session && look(session, boardOf(board));
  if (view && view.at !== "gone") boards.go(board, view.tip);
};

/** Puts a game back after its board was used for something else, if need be on another one. */
export function restore(from: number, board: number) {
  const session = sessionOf(from);
  if (!session) return;
  if (from !== board) {
    drop(from);
    matches.set((s) => ({ games: { ...s.games, [board]: session } }));
  }
  let line: { tree: Tree; path: Path } = { tree: emptyTree(session.start), path: [] };
  session.moves.forEach((uci, i) => {
    line = play(line.tree, line.path, uci) ?? line;
    const left = session.times?.[i];
    if (typeof left === "number") line = { ...line, tree: updateNode(line.tree, line.path, { commands: withClock(undefined, left) }) };
  });
  boards.load(board, { ...line.tree, headers: { ...session.headers, Result: session.over?.result ?? "*" } }, { path: line.path, flipped: session.side === "black" });
  setBoard(board, { dirty: line.path.length > 0 });
}

export const resign = (board: number) => {
  const session = sessionOf(board);
  if (session) finish(board, { result: wins(other(session.side)), reason: "resigned" });
};

/** When the side to move began to think. Missing while no window shows the game: then the clock stands. */
const started = new Map<number, number>();

const ticking = (s: Session) => !!s.clock && !s.over && s.moves.length > s.from;
const mover = (s: Session): Side => ((s.moves.length % 2 === 0) === (turnOf(s.start) === "white") ? "white" : "black");

/** The side whose clock runs. */
export const onClock = (s: Session): Side | undefined => (ticking(s) ? mover(s) : undefined);

function charge(board: number, session: Session, side: Side): Session["clock"] {
  const { clock } = session;
  if (!clock) return undefined;
  const now = Date.now();
  const used = ticking(session) ? now - (started.get(board) ?? now) : 0;
  started.set(board, now);
  return { ...clock, [side]: Math.max(0, clock[side] - used) + (used ? clock.increment : 0) };
}

export function runClock(board: number) {
  if (sessionOf(board)?.clock && !started.has(board)) started.set(board, Date.now());
}
export function pauseClock(board: number) {
  const session = sessionOf(board);
  if (session?.clock && ticking(session) && started.has(board)) change(board, { clock: { ...session.clock, [mover(session)]: timeLeft(board, mover(session)) } });
  started.delete(board);
}
export function timeLeft(board: number, side: Side): number {
  const session = sessionOf(board);
  if (!session?.clock) return 0;
  const since = started.get(board);
  const used = since !== undefined && ticking(session) && mover(session) === side ? Date.now() - since : 0;
  return Math.max(0, session.clock[side] - used);
}
export function checkFlag(board: number) {
  const session = sessionOf(board);
  if (!session || !ticking(session)) return;
  const side = mover(session);
  if (timeLeft(board, side) > 0) return;
  const { tree } = boardOf(board);
  const view = look(session, boardOf(board));
  if (view.at !== "gone") finish(board, flagged(fenAt(tree, view.tip), side));
}
