// What a board window says about a position: material, opening, evaluation, size of the board.
import { type RefObject, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { parseSan } from "chessops/san";
import { makeUci } from "chessops/util";
import { whiteShare } from "@/lib/engine";
import { type MoveNode, type Path, type Tree, nodesAlong, position } from "@/lib/game";
import type { Hint } from "@/lib/state";
import { useOwnerWindow } from "@/ui/chessboard";

const VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const ORDER = "qrbnp";

function count(fen: string) {
  const pieces: Record<string, number> = {};
  for (const c of fen.split(" ")[0] ?? "") if (/[a-z]/i.test(c)) pieces[c] = (pieces[c] ?? 0) + 1;
  return pieces;
}

export interface Material {
  /** Pieces this side has captured, strongest first, as lower case letters. */
  taken: string;
  /** Lead in pawns, 0 when behind or equal. */
  lead: number;
}

export function material(start: string, fen: string): { white: Material; black: Material } {
  const before = count(start);
  const now = count(fen);
  const side = (own: (p: string) => string, other: (p: string) => string) => {
    const lost: Record<string, number> = {};
    let promoted = 0;
    let lead = 0;
    for (const p of ORDER) {
      const gone = (before[other(p)] ?? 0) - (now[other(p)] ?? 0);
      if (gone < 0) promoted -= gone;
      lost[p] = Math.max(0, gone);
      lead += (VALUES[p] ?? 0) * ((now[own(p)] ?? 0) - (now[other(p)] ?? 0));
    }
    // A pawn that became a queen was not captured.
    lost.p = Math.max(0, (lost.p ?? 0) - promoted);
    return { taken: [...ORDER].map((p) => p.repeat(lost[p] ?? 0)).join(""), lead: Math.max(0, lead) };
  };
  const upper = (p: string) => p.toUpperCase();
  const lower = (p: string) => p;
  return { white: side(upper, lower), black: side(lower, upper) };
}

/** Number in front of a move: "8." for White, "8…" for Black. */
export function moveNumber(node: MoveNode): string {
  const [, turn, , , , full] = node.fen.split(" ");
  return turn === "b" ? `${full}.` : `${Number(full) - 1}…`;
}

const GERMAN: Record<string, string> = { S: "N", L: "B", T: "R", D: "Q" };

/** Reads a typed move, English or German: "Nf3", "Sf3", "0-0", "e8=D". */
export function typedMove(fen: string, text: string): string | undefined {
  const san = text.trim().replace(/^\d+(\.+|…)\s*/, "").replace(/[SLTD]/g, (c) => GERMAN[c] ?? c).replace(/0/g, "O");
  const move = parseSan(position(fen), san);
  return move && makeUci(move);
}

const PRIORITY = ["stockfish", "lc0"];

/** The evaluation to show: the strongest engine that has looked at this position. */
export function bestHint(hints: Hint[], fen: string): Hint | undefined {
  const rank = (h: Hint) => (PRIORITY.includes(h.family) ? PRIORITY.indexOf(h.family) : PRIORITY.length) + (h.quiet ? 10 : 0);
  return hints.filter((h) => h.fen === fen && (h.cp !== null || h.mate !== null)).sort((a, b) => rank(a) - rank(b))[0];
}

/** What the bar beside the board shows: the share for White and a short number, as there is little room. */
export function gauge(hint: Hint | undefined, info: { over: boolean; check: boolean; turn: "white" | "black" }): { share: number; text: string } | null {
  if (info.over) {
    if (!info.check) return { share: 50, text: "½" };
    return info.turn === "white" ? { share: 0, text: "0–1" } : { share: 100, text: "1–0" };
  }
  if (!hint) return null;
  const share = whiteShare(hint.cp, hint.mate);
  if (hint.mate !== null) return { share, text: `#${Math.abs(hint.mate)}` };
  const pawns = Math.abs(hint.cp ?? 0) / 100;
  return { share, text: pawns < 9.95 ? pawns.toFixed(1) : String(Math.round(pawns)) };
}

type Opening = Awaited<ReturnType<typeof api.opening>>;
const openings = new Map<string, Opening>();
const BOOK_PLIES = 40;

/** Name of the last known opening position on the way to the current move. */
export function useOpening(tree: Tree, path: Path): Opening {
  const [opening, setOpening] = useState<Opening>(null);
  const key = path.join(",");
  useEffect(() => {
    const abort = new AbortController();
    const fens = nodesAlong(tree, path.slice(0, BOOK_PLIES)).map((n) => n.fen).reverse();
    const search = async () => {
      for (const fen of fens) {
        let found = openings.get(fen);
        if (found === undefined) {
          found = await api.opening(fen, abort.signal);
          openings.set(fen, found);
        }
        if (abort.signal.aborted) return;
        if (found) return setOpening(found);
      }
      setOpening(null);
    };
    // Known positions answer at once; scrolling through a game must not ask for every one of the others.
    const timer = setTimeout(() => void search().catch(() => {}), fens.every((f) => openings.has(f)) ? 0 : 90);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [tree, key]);
  return opening;
}

/** Size of an element, also while it lives in another browser window. */
export function useSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const owner = useOwnerWindow(ref);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      // Hidden tabs measure zero; the board keeps its size until it is visible again.
      if (width && height) setSize((old) => (old.width === width && old.height === height ? old : { width, height }));
    };
    const observer = new owner.ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [ref, owner]);
  return size;
}

export const BAR = 24;
export const GAP = 6;
export const PAD = 10;
const ROW = 26;
export const FOOTER = 36;
const SIDE = 124;

/** Uses the space for the board: player names above and below it, or everything beside it in a low, wide window. */
export function boardLayout(width: number, height: number): { size: number; side: boolean } {
  const frame = 2 * PAD + BAR + GAP;
  const stacked = Math.min(width - frame, height - FOOTER - 2 * ROW - 8);
  const beside = Math.min(width - frame - GAP - SIDE, height - 2 * PAD);
  const side = beside > stacked + 8;
  return { side, size: Math.max(96, Math.floor((side ? beside : stacked) / 8) * 8) };
}

/** Plays a sound for a single step only, not when jumping through the game. */
export function useStep(path: Path, onStep: () => void) {
  const before = useRef(path);
  const latest = useRef(onStep);
  latest.current = onStep;
  useEffect(() => {
    const old = before.current;
    before.current = path;
    if (path !== old && path.length === old.length + 1) latest.current();
  }, [path]);
}
