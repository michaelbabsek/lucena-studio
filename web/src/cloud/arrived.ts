// What the page holds in memory follows the changes that came from other devices.
import { releaseBoards } from "@/dialogs/import-delete";
import { accounts } from "@/dialogs/import-accounts";
import { api } from "@/lib/api";
import { books, loadBooks } from "@/lib/books";
import { nodeAt, parseGame } from "@/lib/game";
import { people } from "@/lib/people";
import { type Board, refresh, state } from "@/lib/state";
import { saved } from "@/panels/games-filters";
import { matches } from "@/panels/play-session";
import type { Outcome } from "./sync";

/** Boards show the new version of their game. One with unsaved moves keeps them, but no longer overwrites the game. */
async function follow(games: number[]) {
  for (const [id, board] of Object.entries(state.get().boards)) {
    const { stored } = board;
    if (stored === undefined || !games.includes(stored)) continue;
    const tree = board.dirty ? undefined : parseGame(await api.pgn("mine", stored));
    state.set((s) => {
      const now = s.boards[Number(id)];
      if (now?.stored !== stored) return {};
      const next: Board = tree && !now.dirty ? { ...now, tree, path: nodeAt(tree, now.path) ? now.path : [] } : { ...now, stored: undefined, dirty: true };
      return { boards: { ...s.boards, [id]: next } };
    });
  }
}

/** Only what somebody has opened already; everything else is read when it is needed. */
const settings: Record<string, () => Promise<void>> = {
  async people() {
    if (people.get().loaded) people.set({ list: (await api.setting<ReturnType<typeof people.get>["list"]>("people")) ?? [] });
  },
  async accounts() {
    if (accounts.get().list) accounts.set({ list: (await api.setting<ReturnType<typeof accounts.get>["list"]>("accounts")) ?? [] });
  },
  async filters() {
    if (saved.get().loaded) saved.set({ filters: (await api.setting<ReturnType<typeof saved.get>["filters"]>("filters")) ?? [] });
  },
  async endgames() {
    if (matches.get().loaded) matches.set({ ...(await api.setting<Pick<ReturnType<typeof matches.get>, "progress" | "own">>("endgames")) });
  },
  async "play-setup"() {
    if (matches.get().loaded) matches.set({ setup: (await api.setting<ReturnType<typeof matches.get>["setup"]>("play-setup")) ?? {} });
  },
};

export async function arrived(outcome: Outcome) {
  if (outcome.games.length) await follow(outcome.games);
  if (outcome.removed.length) await releaseBoards();
  if (outcome.books && books.get().list) await loadBooks();
  for (const key of new Set(outcome.settings)) await settings[key]?.();
  if (outcome.changed || outcome.books || outcome.settings.length) refresh();
}
