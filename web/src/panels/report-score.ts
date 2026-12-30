// Turns engine evaluations into a verdict on every move. Pure functions, no React.
import type { MoveNode } from "@/lib/game";
import { whiteShare } from "@/lib/engine";
import type { Quality } from "@/lib/quality";

/** From White's point of view. `mate: 0` means that the side to move is checkmated. */
export interface Evaluation {
  cp: number | null;
  mate: number | null;
  best: string | null;
  depth?: number;
  /** It comes from an engine window that may still be calculating. */
  live?: boolean;
}

/** Whether a result of an engine window is worth more than the known one. At the same depth only its own newer word counts. */
export function improves(fresh: Evaluation, known: Evaluation): boolean {
  const [now, before] = [fresh.depth ?? 0, known.depth ?? 0];
  if (now !== before) return now > before;
  return !!known.live && (fresh.cp !== known.cp || fresh.mate !== known.mate || fresh.best !== known.best);
}

export type Colour = "white" | "black";
export const PHASES = ["opening", "middlegame", "endgame"] as const;
export type Phase = (typeof PHASES)[number];

export interface Verdict {
  /** Ply after which the position arises; the move is number `ply - 1` in the list. */
  ply: number;
  colour: Colour;
  quality: Quality;
  /** Expected score given away, in percentage points. */
  loss: number;
  best: string | null;
}

export interface Summary {
  accuracy: number | null;
  loss: number | null;
  phases: Record<Phase, number | null>;
  counts: Record<Quality, number>;
}

export const turnOf = (fen: string): Colour => (fen.split(" ")[1] === "b" ? "black" : "white");
export const other = (colour: Colour): Colour => (colour === "white" ? "black" : "white");

/** Expected score for White, 0 to 100. */
export function expected(e: Evaluation, turn: Colour): number {
  if (e.mate === 0) return turn === "white" ? 0 : 100;
  return whiteShare(e.cp, e.mate);
}

/**
 * Quality by loss of expected score. The limits are those of Lichess (0.1, 0.2 and 0.3 on its scale from -1 to 1):
 * https://github.com/lichess-org/lila/blob/master/modules/tree/src/main/Advice.scala
 */
export function rate(loss: number, isBest: boolean): Quality {
  if (isBest) return "best";
  if (loss >= 15) return "blunder";
  if (loss >= 10) return "mistake";
  return loss >= 5 ? "inaccuracy" : "good";
}

export function judge(moves: readonly MoveNode[], start: string, evaluations: readonly (Evaluation | null)[]): (Verdict | null)[] {
  return moves.map((move, i) => {
    const [before, after] = [evaluations[i], evaluations[i + 1]];
    if (!before || !after) return null;
    const colour = turnOf(moves[i - 1]?.fen ?? start);
    const drop = expected(before, colour) - expected(after, other(colour));
    const loss = Math.max(0, colour === "white" ? drop : -drop);
    return { ply: i + 1, colour, quality: rate(loss, before.best === move.uci), loss, best: before.best };
  });
}

const mean = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

function deviation(list: number[]): number {
  const centre = mean(list) ?? 0;
  return Math.sqrt(mean(list.map((n) => (n - centre) ** 2)) ?? 0);
}

/** Accuracy of one move, from the expected score of its player before and after it. */
export function moveAccuracy(before: number, after: number): number {
  if (after >= before) return 100;
  // The last point is a bonus for the uncertainty of the analysis.
  return clamp(103.1668100711649 * Math.exp(-0.04354415386753951 * (before - after)) - 3.166924740191411 + 1, 0, 100);
}

/**
 * Accuracy of a game as published by Lichess: the mean of a volatility-weighted and a harmonic mean of the moves.
 * https://lichess.org/page/accuracy and
 * https://github.com/lichess-org/lila/blob/master/modules/analyse/src/main/AccuracyPercent.scala
 */
export function gameAccuracy(evaluations: readonly Evaluation[], first: Colour): Record<Colour, number | null> {
  const values = evaluations.map((e, i) => {
    const turn = i % 2 === 0 ? first : other(first);
    // Lichess counts a forced mate like ten pawns here.
    const cp = e.mate === null ? clamp(e.cp ?? 0, -1000, 1000) : expected(e, turn) > 50 ? 1000 : -1000;
    return whiteShare(cp, null);
  });
  const size = clamp(Math.floor((values.length - 1) / 10), 2, 8);
  const moves = values.slice(1).map((after, i) => {
    const before = values[i] as number;
    const colour = i % 2 === 0 ? first : other(first);
    // The first moves share the first window, later ones use the window that ends with them.
    const from = Math.max(0, i + 2 - size);
    return {
      colour,
      accuracy: colour === "white" ? moveAccuracy(before, after) : moveAccuracy(100 - before, 100 - after),
      weight: clamp(deviation(values.slice(from, from + size)), 0.5, 12),
    };
  });
  const of = (colour: Colour) => {
    const own = moves.filter((m) => m.colour === colour);
    if (!own.length) return null;
    const weighted = own.reduce((sum, m) => sum + m.accuracy * m.weight, 0) / own.reduce((sum, m) => sum + m.weight, 0);
    const harmonic = own.length / own.reduce((sum, m) => sum + 1 / Math.max(1, m.accuracy), 0);
    return (weighted + harmonic) / 2;
  };
  return { white: of("white"), black: of("black") };
}

/**
 * Plies at which middlegame and endgame begin: few pieces left, or a back rank that has emptied. This follows the
 * divider of Lichess without its measure of how mixed the armies are.
 */
export function phaseStarts(fens: readonly string[]): { middlegame: number | null; endgame: number | null } {
  const facts = fens.map((fen) => {
    const board = fen.split(" ")[0] ?? "";
    const ranks = board.split("/");
    return {
      pieces: board.replace(/[^qrbn]/gi, "").length,
      sparse: (ranks[0] ?? "").replace(/[^a-z]/g, "").length < 4 || (ranks[7] ?? "").replace(/[^A-Z]/g, "").length < 4,
    };
  });
  const middle = facts.findIndex((f) => f.pieces <= 10 || f.sparse);
  const end = facts.findIndex((f) => f.pieces <= 6);
  return { middlegame: middle < 0 || middle === end ? null : middle, endgame: end < 0 ? null : end };
}

export function phaseOf(ply: number, starts: ReturnType<typeof phaseStarts>): Phase {
  if (starts.endgame !== null && ply >= starts.endgame) return "endgame";
  return starts.middlegame !== null && ply >= starts.middlegame ? "middlegame" : "opening";
}

/** Summary per player. An unfinished analysis counts up to its first gap. */
export function summarise(verdicts: readonly (Verdict | null)[], evaluations: readonly (Evaluation | null)[], start: string, starts: ReturnType<typeof phaseStarts>): Record<Colour, Summary> {
  const gap = evaluations.indexOf(null);
  const known = (gap < 0 ? evaluations : evaluations.slice(0, gap)) as Evaluation[];
  const judged = verdicts.slice(0, Math.max(0, known.length - 1)).filter((v) => v !== null);
  const accuracy = gameAccuracy(known, turnOf(start));
  const of = (colour: Colour): Summary => {
    const own = judged.filter((v) => v.colour === colour);
    const counts = { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 };
    for (const v of own) counts[v.quality]++;
    const loss = (phase?: Phase) => mean(own.filter((v) => !phase || phaseOf(v.ply - 1, starts) === phase).map((v) => v.loss));
    return { accuracy: accuracy[colour], loss: loss(), phases: { opening: loss("opening"), middlegame: loss("middlegame"), endgame: loss("endgame") }, counts };
  };
  return { white: of("white"), black: of("black") };
}
