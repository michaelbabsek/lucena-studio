/** How good a move was, from the best to the worst. */
export const QUALITIES = ["best", "good", "inaccuracy", "mistake", "blunder"] as const;
export type Quality = (typeof QUALITIES)[number];

/** What stands in the notation for it. */
export const SYMBOLS: Partial<Record<Quality, { nag: number; text: string }>> = {
  inaccuracy: { nag: 6, text: "?!" },
  mistake: { nag: 2, text: "?" },
  blunder: { nag: 4, text: "??" },
};
