import { ApiError, api } from "@/lib/api";
import { state } from "@/lib/state";

/** After a deletion, boards that showed a deleted game keep it as an unsaved one. */
export async function releaseBoards() {
  for (const [id, board] of Object.entries(state.get().boards)) {
    if (board.stored === undefined) continue;
    const gone = await api.pgn("mine", board.stored).then(() => false, (e: unknown) => e instanceof ApiError);
    if (!gone) continue;
    state.set((s) => {
      const now = s.boards[Number(id)];
      return now?.stored === board.stored ? { boards: { ...s.boards, [id]: { ...now, stored: undefined, dirty: true } } } : {};
    });
  }
}
