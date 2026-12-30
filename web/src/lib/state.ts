import type { Filter } from "./api";
import * as game from "./game";
import type { Path, Tree } from "./game";
import type { Quality } from "./quality";
import { createStore } from "./store";

export interface Board {
  tree: Tree;
  path: Path;
  flipped: boolean;
  /** Set when the game is stored in the user's database, so that saving overwrites it. */
  stored?: number;
  /** Where the game came from, so that lists can point it out. */
  origin?: Origin;
  /** The repertoire this board shows. It then follows every change of it. */
  book?: number;
  dirty: boolean;
}
export interface Origin {
  source: string;
  id: number;
}

/** What an engine window shows on its board: best move, evaluation, colour. */
export interface Hint {
  fen: string;
  uci: string;
  family: string;
  cp: number | null;
  mate: number | null;
  /** How deep the engine has looked, if it goes on by itself. The Game Review takes over what is deeper than its own. */
  depth?: number;
  /** Only for the bar, and only where no engine window has looked. Draws no arrow. */
  quiet?: boolean;
}

/** What the Game Review thinks of the move that led to a position. */
export interface Mark {
  fen: string;
  uci: string;
  quality: Quality;
}

export interface ImportJob {
  id: number;
  name: string;
  progress: number;
  imported: number;
  duplicates: number;
  failed: number;
  errors: { game: number; label: string; reason: string }[];
  done: boolean;
  message: string | null;
}

interface State {
  boards: Record<number, Board>;
  active: number;
  hints: Record<number, Record<string, Hint>>;
  marks: Record<number, Record<string, Mark>>;
  selection: { source: string; filter: Filter };
  jobs: ImportJob[];
  /** Counts up whenever stored games change, so that open windows reload. */
  revision: number;
  dialog: DialogState | null;
  notice: { text: string; error: boolean } | null;
}

export type DialogState =
  | { type: "import"; files?: File[] }
  | { type: "account" }
  /** The login for the synchronisation; `account` is about Lichess and Chess.com. */
  | { type: "cloud" }
  | { type: "setup"; board: number }
  /** A game against the computer. With `line` that position is chosen already, and `side` is the user's. */
  | { type: "play"; line?: { tree: Tree; path: Path }; side?: "white" | "black"; watch?: boolean }
  | { type: "save"; board: number }
  | { type: "edit"; id: number }
  | { type: "database" }
  | { type: "restore" }
  | { type: "book" }
  | { type: "rename"; id: number; name: string }
  | { type: "deleteGames"; ids: number[] }
  | { type: "deleteDatabase"; id: number; name: string; games: number }
  | { type: "job"; id: number };

const fresh = (): Board => ({ tree: game.emptyTree(), path: [], flipped: false, dirty: false });
const EMPTY = fresh();

export const state = createStore<State>({
  boards: { 1: EMPTY },
  active: 1,
  hints: {},
  marks: {},
  selection: { source: "mine", filter: {} },
  jobs: [],
  revision: 0,
  dialog: null,
  notice: null,
});

export const boardOf = (id: number) => state.get().boards[id] ?? EMPTY;
export const useBoard = (id: number) => state.use((s) => s.boards[id] ?? EMPTY);

function change(id: number, update: (b: Board) => Partial<Board>) {
  state.set((s) => {
    const board = s.boards[id] ?? fresh();
    return { boards: { ...s.boards, [id]: { ...board, ...update(board) } } };
  });
}

export const boards = {
  /** Adds an empty board without making it the active one. */
  create(id: number) {
    state.set((s) => (s.boards[id] ? {} : { boards: { ...s.boards, [id]: fresh() } }));
  },
  /** Empties a board that is not in use. */
  clear(id: number) {
    state.set((s) => ({ boards: { ...s.boards, [id]: fresh() } }));
  },
  load(id: number, tree: Tree, options: { stored?: number; origin?: Origin; book?: number; path?: Path; flipped?: boolean } = {}) {
    change(id, (b) => ({ tree, path: options.path ?? [], stored: options.stored, origin: options.origin, book: options.book, flipped: options.flipped ?? b.flipped, dirty: false }));
    state.set({ active: id });
  },
  activate(id: number) {
    if (state.get().active !== id) state.set({ active: id });
  },
  go(id: number, path: Path) {
    change(id, () => ({ path }));
  },
  step(id: number, to: "first" | "previous" | "next" | "last") {
    change(id, (b) => {
      if (to === "first") return { path: [] };
      if (to === "previous") return { path: b.path.slice(0, -1) };
      if (to === "last") return { path: game.mainlineEnd(b.tree, b.path) };
      const next = [...b.path, 0];
      return { path: game.nodeAt(b.tree, next) ? next : b.path };
    });
  },
  /** Returns false for an illegal move, so that the board can snap back. */
  play(id: number, ...moves: string[]): boolean {
    const board = boardOf(id);
    let now = { tree: board.tree, path: board.path };
    for (const uci of moves) {
      const next = game.play(now.tree, now.path, uci);
      if (!next) return false;
      now = next;
    }
    change(id, (b) => ({ ...now, dirty: b.dirty || now.tree !== b.tree }));
    return true;
  },
  flip: (id: number) => change(id, (b) => ({ flipped: !b.flipped })),
  annotate(id: number, note: { comment?: string; nags?: number[] }) {
    change(id, (b) => ({ tree: game.updateNode(b.tree, b.path, note), dirty: true }));
  },
  promote: (id: number) => change(id, (b) => ({ ...game.promote(b.tree, b.path), dirty: true })),
  remove: (id: number) => change(id, (b) => ({ ...game.remove(b.tree, b.path), dirty: true })),
  saved(id: number, stored: number, headers: Record<string, string>) {
    change(id, (b) => ({ stored, origin: { source: "mine", id: stored }, book: undefined, dirty: false, tree: { ...b.tree, headers } }));
  },
  /** A stored game got other headers. Boards that show it take them over and keep moves that are not saved. */
  described(stored: number, headers: Record<string, string>) {
    state.set((s) => ({ boards: Object.fromEntries(Object.entries(s.boards).map(([id, b]) => [id, b.stored === stored ? { ...b, tree: { ...b.tree, headers } } : b])) }));
  },
  hint(id: number, panel: string, hint: Hint | null) {
    state.set((s) => {
      const { [panel]: old, ...rest } = s.hints[id] ?? {};
      if (!old && !hint) return {};
      return { hints: { ...s.hints, [id]: hint ? { ...rest, [panel]: hint } : rest } };
    });
  },
  mark(id: number, panel: string, mark: Mark | null) {
    state.set((s) => {
      const { [panel]: old, ...rest } = s.marks[id] ?? {};
      if (!old && !mark) return {};
      return { marks: { ...s.marks, [id]: mark ? { ...rest, [panel]: mark } : rest } };
    });
  },
};

export const refresh = () => state.set((s) => ({ revision: s.revision + 1 }));
export const openDialog = (dialog: DialogState | null) => state.set({ dialog });
export const notify = (text: string, error = false) => state.set({ notice: { text, error } });
