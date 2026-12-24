// The endgame school: theoretical positions, each checked with Stockfish (see `goal`).
export type Goal = "win" | "draw";

export const GROUPS = ["pawns", "rooks", "queens", "minor", "mates"] as const;

export interface Endgame {
  id: string;
  group: (typeof GROUPS)[number];
  fen: string;
  /** The side you play. It is not always the side to move. */
  side: "white" | "black";
  goal: Goal;
}

export const ENDGAMES = [
  { id: "keySquares", group: "pawns", fen: "8/8/4k3/8/4K3/8/4P3/8 w - - 0 1", side: "white", goal: "win" },
  { id: "opposition", group: "pawns", fen: "8/4k3/8/3KP3/8/8/8/8 b - - 0 1", side: "black", goal: "draw" },
  { id: "square", group: "pawns", fen: "8/8/8/P7/4k3/8/8/7K b - - 0 1", side: "black", goal: "draw" },
  { id: "reti", group: "pawns", fen: "7K/8/k1P5/7p/8/8/8/8 w - - 0 1", side: "white", goal: "draw" },
  { id: "triangle", group: "pawns", fen: "2k5/8/p1P5/P2K4/8/8/8/8 w - - 0 1", side: "white", goal: "win" },
  { id: "breakthrough", group: "pawns", fen: "8/ppp5/8/PPP3k1/8/8/8/6K1 w - - 0 1", side: "white", goal: "win" },
  { id: "trebuchet", group: "pawns", fen: "8/8/8/4p3/4P2K/8/1k6/8 w - - 0 1", side: "white", goal: "win" },
  { id: "lucena", group: "rooks", fen: "3K4/3P1k2/8/8/8/8/2r5/4R3 w - - 0 1", side: "white", goal: "win" },
  { id: "philidor", group: "rooks", fen: "4k3/7R/8/3KP3/8/8/8/r7 b - - 0 1", side: "black", goal: "draw" },
  { id: "vancura", group: "rooks", fen: "R7/6k1/P7/8/5K2/8/8/r7 b - - 0 1", side: "black", goal: "draw" },
  { id: "backRank", group: "rooks", fen: "1r4k1/R7/6P1/6K1/8/8/8/8 w - - 0 1", side: "black", goal: "draw" },
  { id: "rookPawn", group: "rooks", fen: "6K1/8/2k5/1p6/8/8/8/7R w - - 0 1", side: "white", goal: "win" },
  { id: "queenPawn", group: "queens", fen: "6K1/8/8/8/7Q/8/3pk3/8 w - - 0 1", side: "white", goal: "win" },
  { id: "bishopPawn", group: "queens", fen: "8/6K1/8/8/4Q3/8/1kp5/8 w - - 0 1", side: "black", goal: "draw" },
  { id: "queenRook", group: "queens", fen: "1k6/1r6/2K5/Q7/8/8/8/8 w - - 0 1", side: "white", goal: "win" },
  { id: "wrongBishop", group: "minor", fen: "8/8/5k2/8/5K1P/3B4/8/8 b - - 0 1", side: "black", goal: "draw" },
  { id: "oppositeBishops", group: "minor", fen: "8/2bk4/8/3P1K2/2B1P3/8/8/8 b - - 0 1", side: "black", goal: "draw" },
  { id: "rookBishop", group: "minor", fen: "6k1/R7/6K1/8/2b5/8/8/8 b - - 0 1", side: "black", goal: "draw" },
  { id: "knightPawn", group: "minor", fen: "K7/8/8/1N6/8/5kp1/8/8 w - - 0 1", side: "white", goal: "draw" },
  { id: "rookMate", group: "mates", fen: "8/8/8/3k4/8/8/8/R3K3 w - - 0 1", side: "white", goal: "win" },
  { id: "bishopsMate", group: "mates", fen: "8/8/8/3k4/8/8/8/2B1KB2 w - - 0 1", side: "white", goal: "win" },
  { id: "knightMate", group: "mates", fen: "7k/5K2/8/6N1/4B3/8/8/8 w - - 0 1", side: "white", goal: "win" },
] as const satisfies readonly Endgame[];

export type EndgameId = (typeof ENDGAMES)[number]["id"];
