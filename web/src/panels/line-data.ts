// Lines of moves outside a game tree.
export interface Move {
  san: string;
  uci: string;
}

/** "3." before a move of White, "3…" before a move of Black that stands alone. */
export const moveLabel = (ply: number, alone: boolean) => (ply % 2 === 0 ? `${ply / 2 + 1}.` : alone ? `${(ply + 1) / 2}…` : "");

/** The line as PGN, so that the board also has the moves that lead to the position. */
export function linePgn(line: Move[]): string {
  return `[Event "Repertoire"]\n[Result "*"]\n\n${line.map((m, i) => `${moveLabel(i, i === 0)}${m.san}`).join(" ")} *\n`;
}
