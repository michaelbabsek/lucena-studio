// The pitfalls of a whole repertoire or game: which of its moves have a trickier alternative that costs next to nothing.
import { useCallback, useEffect, useRef, useState } from "react";
import { type Drill, type Side, addLine, drillsOf, lineTo, placesOf, positionKey } from "@/lib/book";
import { type MoveNode, type Tree, emptyTree, nodesAlong, play } from "@/lib/game";
import type { Move, Settings, Step } from "./pitfalls-logic";
import { turnOf } from "./report-score";

/** A position in which the repertoire has a move, or the player of a game made one. */
export interface Decision {
  /** Where the game began, if not in the usual position. */
  start?: string;
  /** The moves that lead there. */
  line: MoveNode[];
  path: Drill["path"];
  fen: string;
  played: string[];
}

export interface Idea {
  /** Index of the decision. */
  at: number;
  /** The move of the repertoire it is compared with. */
  played: Move;
  /** The alternative and how it goes on. */
  moves: Move[];
  /** Centipawns against the move of the repertoire; negative if the alternative is better. */
  cost: number;
  /** Percentage points of winning chance more than with the move of the repertoire. */
  better: number;
  gain: number;
  before: number;
  /** Percent of the games that get to this position. */
  reach: number;
  depth: number;
  /** Only fills up the list: no worse than the own move, but opponents give away no more either. */
  quiet: boolean;
  steps: Step[];
}

export const MAX_DECISIONS = 2000;

/**
 * The positions in which the repertoire has a move, the early ones first: they come up most often. A position that can be
 * reached in several ways is there once for each, because all of them count for how often it comes up.
 */
export function decisionsOf(tree: Tree, side: Side, most = MAX_DECISIONS): Decision[] {
  const places = placesOf(tree);
  const positions = drillsOf(tree, side).map(({ key, answers }) => {
    const ways = (places.get(key) ?? []).map(({ path, node }) => ({ line: lineTo(tree, path), path, fen: node?.fen ?? tree.start, played: answers.map((n) => n.uci) }));
    return ways.sort((a, b) => a.path.length - b.path.length);
  });
  positions.sort((a, b) => (a[0]?.path.length ?? 0) - (b[0]?.path.length ?? 0));
  // If there are too many, further ways go before positions do. What the server returns belongs to the first way.
  const first = positions.flatMap((ways) => ways.slice(0, 1));
  return [...first, ...positions.flatMap((ways) => ways.slice(1))].slice(0, most);
}

/** Every position of a game in which this side made a move. */
export function decisionsIn(start: string, moves: readonly MoveNode[], side: Side): Decision[] {
  const all = moves.map((move, i) => ({ start, line: moves.slice(0, i), path: moves.slice(0, i).map(() => 0), fen: moves[i - 1]?.fen ?? start, played: [move.uci] }));
  return all.filter((d) => turnOf(d.fen) === side);
}

export const positionsIn = (decisions: readonly Decision[]) => new Set(decisions.map((d) => positionKey(d.fen))).size;

/** The way to the decision and some of the moves from there, as nodes that a repertoire or a board can take. */
export function nodesOf(decision: Decision, ucis: readonly string[]): MoveNode[] {
  let now: { tree: Tree; path: Decision["path"] } = { tree: emptyTree(), path: [] };
  for (const uci of [...decision.line.map((n) => n.uci), ...ucis]) {
    const next = play(now.tree, now.path, uci);
    if (!next) break;
    now = next;
  }
  return nodesAlong(now.tree, now.path);
}

/** How many moves of the idea the repertoire lacks. */
export const missing = (tree: Tree, decision: Decision, idea: Idea) => addLine(tree, nodesOf(decision, idea.moves.map((m) => m.uci))).added;

export const keyOfIdea = (decision: Decision, idea: Idea) => `${decision.fen}|${idea.moves.map((m) => m.uci).join(" ")}`;

/** The repertoire or the game that is searched. */
export interface Subject {
  id: number | string;
  side: Side;
  /** The positions of a game have come up for certain, however rare its moves are. */
  certain?: boolean;
}

type News = { checked: number; total: number; positions: number; seconds: number; done: boolean; ideas: Idea[] };
type Event = ({ type: "state" } & News) | { type: "error"; message: string };

export interface BookSearch extends News {
  book: Subject;
  settings: Settings;
  decisions: Decision[];
}

export const requestOf = ({ book, settings, decisions }: Pick<BookSearch, "book" | "settings" | "decisions">) => ({
  ...settings,
  side: book.side,
  // A position that begins a game of its own counts in full.
  decisions: decisions.map((d) => (book.certain ? { start: d.fen, moves: [], played: d.played } : { start: null, moves: d.line.map((n) => n.uci), played: d.played })),
});

/** One search at a time. Its results stay when it is stopped; closing the window ends it. */
export function useBookSearch() {
  const [search, setSearch] = useState<BookSearch | null>(null);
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
    (what: Pick<BookSearch, "book" | "settings" | "decisions">) => {
      stop();
      setError(null);
      setRunning(true);
      setSearch({ ...what, checked: 0, total: positionsIn(what.decisions), positions: 0, seconds: 0, done: false, ideas: [] });
      const { protocol, host } = window.location;
      const ws = new WebSocket(`${protocol === "https:" ? "wss" : "ws"}://${host}/api/pitfalls/repertoire`);
      socket.current = ws;
      ws.onopen = () => ws.send(JSON.stringify(requestOf(what)));
      ws.onmessage = (message) => {
        if (socket.current !== ws) return;
        const event = JSON.parse(String(message.data)) as Event;
        if (event.type === "error") {
          setError(event.message);
          return stop();
        }
        const { type: _, ...news } = event;
        setSearch({ ...what, ...news });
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
