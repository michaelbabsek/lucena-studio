// What a new installation shows on its boards: a famous game, an opening and an endgame instead of three empty boards.
import { api } from "@/lib/api";
import { emptyTree, mainlineEnd, parseGame, type Tree } from "@/lib/game";
import type { Board } from "@/lib/state";

const NAJDORF = "1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 *";

const board = (tree: Tree, ply: number, stored?: number): Board => ({ tree, path: mainlineEnd(tree, []).slice(0, ply), flipped: false, stored, dirty: false });

/** A game that comes with the program; an empty board if it is not there. */
async function classic(player: string, ply: number): Promise<Board> {
  try {
    // Sample games do not count as the user's own, so the server lists them only when asked for their folder.
    const folder = (await api.collections()).find((c) => c.sample);
    if (!folder) return board(emptyTree(), 0);
    const { games } = await api.games({ source: "mine", filter: { player, collection: folder.id }, sort: "date", descending: true, limit: 1, offset: 0 });
    const found = games[0];
    if (found) return board(parseGame(await api.pgn("mine", found.id)), ply, found.id);
  } catch {
    // The program works without its sample games.
  }
  return board(emptyTree(), 0);
}

export async function firstBoards(): Promise<Record<number, Board>> {
  const [game, endgame] = await Promise.all([classic("Topalov, Veselin", 47), classic("Building a bridge", 0)]);
  return { 1: game, 2: board(parseGame(NAJDORF), 10), 3: endgame, 4: board(emptyTree(), 0) };
}
