/** Theoretical endings for the position of the day. The results and first moves were checked with Stockfish 19. */
export interface Endgame {
  /** Also the name of the texts: `home.endgame.<id>` and `home.endgame.<id>.idea`. */
  id: string;
  fen: string;
  /** What the side to move can reach. */
  goal: "win" | "draw";
  /** The first move, as UCI. */
  solution: string;
}

export const LUCENA = "1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1";

export const endgames: readonly Endgame[] = [
  { id: "philidor", fen: "4k3/7R/r7/3KP3/8/8/8/8 b - - 0 1", goal: "draw", solution: "a6b6" },
  { id: "breakthrough", fen: "8/ppp5/8/PPP5/6k1/8/8/6K1 w - - 0 1", goal: "win", solution: "b5b6" },
  { id: "vancura", fen: "R7/6k1/P4r2/1K6/8/8/8/8 b - - 0 1", goal: "draw", solution: "f6f5" },
  { id: "opposition", fen: "8/8/4k3/8/5K2/4P3/8/8 w - - 0 1", goal: "win", solution: "f4e4" },
  { id: "reti", fen: "7K/8/k1P5/7p/8/8/8/8 w - - 0 1", goal: "draw", solution: "h8g7" },
  { id: "saavedra", fen: "8/8/1KP5/3r4/8/8/8/k7 w - - 0 1", goal: "win", solution: "c6c7" },
  { id: "queenBishopPawn", fen: "6K1/8/8/8/8/1Q6/1kp5/8 b - - 0 1", goal: "draw", solution: "b2a1" },
  { id: "bishopKnight", fen: "7k/8/5K2/5N2/4B3/8/8/8 w - - 0 1", goal: "win", solution: "f5h4" },
  { id: "backRank", fen: "8/4k3/4P3/4K3/8/8/8/8 b - - 0 1", goal: "draw", solution: "e7e8" },
  { id: "lasker", fen: "8/k7/3p4/p2P1p2/P2P1P2/8/8/K7 w - - 0 1", goal: "win", solution: "a1b1" },
  { id: "queenCentrePawn", fen: "4Q1K1/8/8/8/8/8/3kp3/8 w - - 0 1", goal: "win", solution: "e8d8" },
  { id: "wrongBishop", fen: "8/6k1/8/6KP/8/3B4/8/8 b - - 0 1", goal: "draw", solution: "g7h8" },
  { id: "triangulation", fen: "2k5/8/p1P5/P2K4/8/8/8/8 w - - 0 1", goal: "win", solution: "d5d4" },
  { id: "trebuchet", fen: "8/8/8/3p2K1/1k1P4/8/8/8 w - - 0 1", goal: "draw", solution: "g5f4" },
  { id: "twoBishops", fen: "4k3/8/8/8/8/8/8/2B1KB2 w - - 0 1", goal: "win", solution: "e1d2" },
];

/** Days since 1970 in local time, so that the choice changes at midnight. */
export const dayNumber = (now: Date) => Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000);

export const pick = <T,>(list: readonly T[], n: number): T | undefined => list[((n % list.length) + list.length) % list.length];
