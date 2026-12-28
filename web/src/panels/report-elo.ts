// Playing strength from the moves of a game, as Maia sees it. Pure functions, no React.
import type { Colour } from "./report-score";
import { type Phase, other, phaseOf, type phaseStarts } from "./report-score";

/** Percentage points that the levels must differ by. A forced move is played on every level and says nothing. */
const FLAT = 0.1;
/** Fewer moves than this are no basis for a number. */
export const ENOUGH = 5;

/** The level that plays this move most often, as an index. */
export function bestLevel(percent: readonly number[]): number | null {
  const top = Math.max(...percent);
  return percent.length && top - Math.min(...percent) >= FLAT ? percent.indexOf(top) : null;
}

/** Before the first move: most players are somewhere around here. Unusual strengths need more evidence. */
const PRIOR = { elo: 1500, spread: 350 };
/** The least share in percent, so that a single strange move does not rule a level out. */
const LEAST = 0.5;

export interface Strength {
  elo: number;
  /** Where the strength probably lies: one standard deviation to each side. */
  range: [number, number];
}

const round = (n: number, step: number) => Math.round(n / step) * step;

/**
 * The strength that explains all these moves together. Every level gets a probability: how likely it is to play exactly
 * these moves. The estimate is the average of the levels weighted with it, so a move counts the more, the more the levels
 * differ on it. Uses nothing but the moves given.
 *
 * Checked with the 5M network on 67 rated Lichess games (134 players): 168 points off on average, against 220 for the
 * average of the best level of each move. The real rating was in the range for 62 % of the players.
 */
export function strength(plies: readonly (readonly number[])[], levels: readonly number[]): Strength | null {
  if (!levels.length || plies.filter((p) => bestLevel(p) !== null).length < ENOUGH) return null;
  const logs = levels.map((elo, i) => plies.reduce((sum, p) => sum + Math.log(Math.max(p[i] ?? 0, LEAST)), 0) - ((elo - PRIOR.elo) / PRIOR.spread) ** 2 / 2);
  const top = Math.max(...logs);
  const weights = logs.map((l) => Math.exp(l - top));
  const total = weights.reduce((a, b) => a + b, 0);
  const average = (value: (elo: number) => number) => levels.reduce((sum, elo, i) => sum + value(elo) * (weights[i] ?? 0), 0) / total;
  const elo = average((l) => l);
  // The levels are steps apart, so the range is never narrower than half a step.
  const step = levels.length > 1 ? (levels[1] ?? 0) - (levels[0] ?? 0) : 0;
  const spread = Math.max(step / 2, Math.sqrt(average((l) => (l - elo) ** 2)));
  const inside = (n: number) => Math.min(levels.at(-1) ?? n, Math.max(levels[0] ?? n, round(n, 50)));
  return { elo: round(elo, 10), range: [inside(elo - spread), inside(elo + spread)] };
}

export interface Estimate {
  all: Strength | null;
  /** Moves that say something. */
  moves: number;
  phases: Record<Phase, Strength | null>;
}

export function estimate(plies: readonly (readonly number[] | undefined)[], levels: readonly number[], first: Colour, starts: ReturnType<typeof phaseStarts>): Record<Colour, Estimate> {
  const known = plies.flatMap((percent, i) => (percent ? [{ colour: i % 2 ? other(first) : first, phase: phaseOf(i, starts), percent }] : []));
  const of = (colour: Colour): Estimate => {
    const own = known.filter((m) => m.colour === colour);
    const phase = (p: Phase) => strength(own.filter((m) => m.phase === p).map((m) => m.percent), levels);
    return {
      all: strength(own.map((m) => m.percent), levels),
      moves: own.filter((m) => bestLevel(m.percent) !== null).length,
      phases: { opening: phase("opening"), middlegame: phase("middlegame"), endgame: phase("endgame") },
    };
  };
  return { white: of("white"), black: of("black") };
}
