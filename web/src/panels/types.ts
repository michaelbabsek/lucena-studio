export type PanelKind = "board" | "notation" | "engine" | "explorer" | "games" | "library" | "training" | "book" | "levels" | "pitfalls" | "players" | "report" | "play" | "events" | "atlas";

/** Everything a window remembers. Saved with the layout, so it must stay plain JSON. */
export interface PanelParams {
  kind: PanelKind;
  /** Number of the linked board. */
  board?: number;
  /** Engine id for engine windows. */
  engine?: string;
  /** Playing strength for engines that let one choose it. */
  elo?: number;
  /** Explorer: "mine", "masters" (live) or the id of a reference database. */
  source?: string;
  lines?: number;
  threads?: number;
  depth?: number;
  running?: boolean;
  /** Free for the window itself, for example the chosen player. */
  options?: Record<string, string | number | boolean>;
}

export interface PanelProps {
  id: string;
  params: PanelParams;
  update: (change: Partial<PanelParams>) => void;
}

/** Windows that follow a board. The others work on the database. */
export const LINKED: ReadonlySet<PanelKind> = new Set(["board", "notation", "book", "engine", "explorer", "levels", "pitfalls", "report", "play", "atlas"]);
