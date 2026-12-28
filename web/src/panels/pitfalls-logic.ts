// Lines in which people of a chosen strength go wrong: what the server finds, and how the window arranges it.
import { useCallback, useEffect, useRef, useState } from "react";
import { START_FEN, type Path, type Tree, describeLine, emptyTree, fenAt, play } from "@/lib/game";
import { movesTo } from "./engine-logic";
import { type Colour, type Quality, rate, turnOf } from "./report-score";

export interface Move {
  uci: string;
  san: string;
}
export interface Reply extends Move {
  /** How many of the players choose it. */
  percent: number;
  /** Winning chance it gives away, in percentage points. */
  loss: number;
  cp: number | null;
  mate: number | null;
  /** What to play after a mistake. */
  answer: Move | null;
  best?: boolean;
}
/** A decision of the opponent. */
export interface Step {
  /** How many moves of the line were played before it. */
  at: number;
  gain: number;
  /** Percent of the players who play an inaccuracy or worse. */
  mistake: number;
  replies: Reply[];
}
export interface PitLine {
  moves: Move[];
  /** What opponents give away on average less `price`, in percentage points of the expected score. */
  gain: number;
  /** What the own moves give away on the same scale, as far as opponents do not give it back. */
  price: number;
  /** Centipawns that the own moves of the line give away against best play. */
  cost: number;
  reach: number;
  cp: number | null;
  mate: number | null;
  depth: number;
  /** Only fills up the list: the opponent gives away next to nothing. */
  quiet: boolean;
  steps: Step[];
}

/** How much time the opponent has: with more of it people play fewer bad moves, above all fewer obvious ones. */
export const PACES = ["classical", "blitz"] as const;
export type Pace = (typeof PACES)[number];

export interface Settings {
  engine: string;
  elo: number | null;
  pace: Pace;
  /** Centipawns. */
  delta: number;
  /** How many of the best lines are listed and checked. */
  lines: number;
}
/** Where a search began. It goes on there while the user looks at something else. */
export interface Place {
  start: string;
  moves: string[];
  fen: string;
}

export const placeOf = (tree: Tree, path: Path): Place => ({ start: tree.start, moves: movesTo(tree, path), fen: fenAt(tree, path) });
/** The search is for the side to move. */
export const sideOf = (place: Place): Colour => turnOf(place.fen);
export const samePlace = (a: Place, b: Place) => a.start === b.start && a.moves.join() === b.moves.join();
export const sameSettings = (a: Settings, b: Settings) => a.engine === b.engine && a.elo === b.elo && a.pace === b.pace && a.delta === b.delta && a.lines === b.lines;

/** Below this depth a line comes from the quick look over all moves, and its numbers may still change. */
export const CHECKED_DEPTH = 12;
export const isProvisional = (line: Pick<PitLine, "depth">) => line.depth < CHECKED_DEPTH;

export const keyOf = (line: PitLine) => line.moves.map((m) => m.uci).join(" ");
export const qualityOf = (reply: Reply): Quality => rate(reply.loss, !!reply.best);

/** What most of those play who go wrong at the end of the line. */
export function typicalMistake(line: PitLine): Reply | undefined {
  const replies = line.steps.at(-1)?.replies.filter((r) => !r.best) ?? [];
  return replies.filter((r) => r.loss >= 5).sort((a, b) => b.percent - a.percent)[0];
}

/** The order of the server, but the row the user reads stays where it is, even if the search has dropped it. */
export function arrange(old: PitLine[], fresh: PitLine[], open: string | null): PitLine[] {
  const at = open === null ? -1 : old.findIndex((l) => keyOf(l) === open);
  if (at < 0) return fresh;
  const kept = fresh.find((l) => keyOf(l) === open) ?? (old[at] as PitLine);
  const rest = fresh.filter((l) => l !== kept);
  return [...rest.slice(0, at), kept, ...rest.slice(at)];
}

/** Where the entries begin that only fill up a list, or -1 if there are none. */
export function quietFrom(entries: readonly { quiet: boolean }[]): number {
  const at = entries.findLastIndex((e) => !e.quiet) + 1;
  return at < entries.length ? at : -1;
}

/** Moves with their numbers. Those before `from` are left out. */
export const labelled = (fen: string, ucis: string[], from = 0) => {
  const all = describeLine(fen, ucis, 200);
  return all.slice(from).map((m, i) => ({ ...m, label: i === 0 && !m.label ? describeLine(fenAfterMoves(fen, ucis.slice(0, from)), [m.uci])[0]?.label ?? "" : m.label }));
};

function walk(start: string, ucis: string[]): { tree: Tree; path: Path } {
  let now: { tree: Tree; path: Path } = { tree: emptyTree(start), path: [] };
  for (const uci of ucis) now = play(now.tree, now.path, uci) ?? now;
  return now;
}
const fenAfterMoves = (fen: string, ucis: string[]) => {
  const { tree, path } = walk(fen, ucis);
  return fenAt(tree, path);
};

/** Where the moves are in a tree, if it still has all of them. */
export function pathOf(tree: Tree, place: Place): Path | null {
  if (tree.start !== place.start) return null;
  const path: number[] = [];
  let list = tree.children;
  for (const uci of place.moves) {
    const at = list.findIndex((n) => n.uci === uci);
    if (at < 0) return null;
    path.push(at);
    list = list[at]?.children ?? [];
  }
  return path;
}

/**
 * How far a position has come on a line: `at` moves of it are played. `reply` is the move with which the game left it.
 * Nothing if the game does not go through the place where the line begins.
 */
export function progress(place: Place, ucis: string[], now: Place): { at: number; reply?: string } | null {
  if (now.start !== place.start || place.moves.some((m, i) => m !== now.moves[i])) return null;
  const rest = now.moves.slice(place.moves.length);
  let at = 0;
  while (at < rest.length && rest[at] === ucis[at]) at++;
  return at < rest.length ? { at, reply: rest[at] } : { at };
}

/** Whether a position is on the line, or beside it by a reply of the opponent and the answer to it. */
export function onLine(place: Place, ucis: string[], now: Place): boolean {
  const seen = progress(place, ucis, now);
  return !!seen && now.moves.length - place.moves.length - seen.at <= 2;
}

/** The decision of the opponent to show when `at` moves are played: the last one, or the one that comes first. */
export const stepAt = (line: PitLine, at: number): Step | undefined => line.steps.findLast((s) => s.at <= at) ?? line.steps[0];

type Event = { type: "state"; positions: number; seconds: number; done: boolean; lines: PitLine[] } | { type: "error"; message: string };

export interface Search {
  place: Place;
  settings: Settings;
  positions: number;
  seconds: number;
  done: boolean;
  lines: PitLine[];
}

/** One search at a time. Its results stay when it is stopped; closing the window ends it. */
export function usePitfalls() {
  const [search, setSearch] = useState<Search | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const socket = useRef<WebSocket | null>(null);

  const stop = useCallback(() => {
    const ws = socket.current;
    socket.current = null;
    ws?.close();
    setRunning(false);
  }, []);
  useEffect(() => stop, [stop]);

  const run = useCallback(
    (place: Place, settings: Settings) => {
      stop();
      setError(null);
      setRunning(true);
      setSearch({ place, settings, positions: 0, seconds: 0, done: false, lines: [] });
      const { protocol, host } = window.location;
      const ws = new WebSocket(`${protocol === "https:" ? "wss" : "ws"}://${host}/api/pitfalls/session`);
      socket.current = ws;
      ws.onopen = () => ws.send(JSON.stringify({ ...settings, side: sideOf(place), start: place.start === START_FEN ? null : place.start, moves: place.moves }));
      ws.onmessage = (message) => {
        if (socket.current !== ws) return;
        const event = JSON.parse(String(message.data)) as Event;
        if (event.type === "error") {
          setError(event.message);
          return stop();
        }
        const { type: _, ...news } = event;
        setSearch({ place, settings, ...news });
        if (news.done) stop();
      };
      ws.onclose = () => {
        if (socket.current !== ws) return;
        setError("connection lost");
        stop();
      };
    },
    [stop],
  );
  return { search, running, error, run, stop };
}
