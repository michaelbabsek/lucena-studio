// The games the start page shows: the classics from the user's database, or strong games of a reference database.
import { type GameRow, api } from "@/lib/api";
import { type MoveNode, type Tree, START_FEN, mainlineEnd, nodesAlong, parseGame } from "@/lib/game";
import { LUCENA } from "./home-endgames";

export interface Show {
  source: string;
  row: GameRow;
  tree: Tree;
  moves: MoveNode[];
  /** Number of half-moves up to the moment the game is known for. */
  key: number;
}

/** Half-moves up to the famous move, by White's name and year. */
const FAMOUS: Record<string, number> = {
  "Anderssen, Adolf 1851": 43,
  "Anderssen, Adolf 1852": 41,
  "Morphy, Paul 1858": 31,
  "Rotlewi, Georg 1907": 44,
  "Reti, Richard 1910": 17,
  "Lasker, Edward 1912": 21,
  "Byrne, Donald 1956": 34,
  "Fischer, Robert James 1972": 75,
  "Deep Blue 1997": 15,
  "Kasparov, Garry 1999": 47,
  "Carlsen, Magnus 2016": 99,
};

export function keyPly(row: Pick<GameRow, "white" | "date">, moves: readonly MoveNode[]): number {
  const famous = FAMOUS[`${row.white} ${row.date.slice(0, 4)}`];
  if (famous && famous <= moves.length) return famous;
  const marked = moves.findIndex((m) => m.nags.includes(3));
  return marked >= 0 ? marked + 1 : Math.ceil(moves.length * 0.66);
}

async function load(source: string, rows: GameRow[]): Promise<Show[]> {
  const pgns = await Promise.all(rows.map((row) => api.pgn(source, row.id)));
  return rows.map((row, i) => {
    const tree = parseGame(pgns[i] ?? "");
    const moves = nodesAlong(tree, mainlineEnd(tree, []));
    return { source, row, tree, moves, key: keyPly(row, moves) };
  });
}

export interface Shelf {
  classics: Show[];
  /** Whole games, for the large board. */
  replay: Show[];
  lucena: Show | undefined;
  recent: GameRow[];
}

const RECENT = 6;

export async function loadShelf(): Promise<Shelf> {
  const collections = await api.collections();
  const shelf = collections.find((c) => c.name === "Classics" && c.games > 0);
  const [rows, latest] = await Promise.all([
    shelf ? api.games({ source: "mine", filter: { collection: shelf.id }, sort: "date", descending: false, limit: 40, offset: 0 }) : undefined,
    api.games({ source: "mine", filter: {}, sort: "date", descending: true, limit: RECENT + Math.min(shelf?.games ?? 0, 40), offset: 0 }),
  ]);
  const shows = await load("mine", rows?.games ?? []);
  const classics = shows.filter((s) => s.tree.start === START_FEN && s.moves.length > 0);
  return {
    classics,
    replay: classics.length ? classics : await strongGames(),
    lucena: shows.find((s) => s.tree.start === LUCENA),
    recent: latest.games.filter((g) => g.collection !== shelf?.id).slice(0, RECENT),
  };
}

async function strongGames(): Promise<Show[]> {
  const reference = (await api.sources()).find((s) => s.id !== "mine" && s.games > 0);
  if (!reference) return [];
  // Above 2900 there are only engines.
  const { games } = await api.games({ source: reference.id, filter: { maxElo: 2900, minMoves: 20 }, sort: "elo", descending: true, limit: 8, offset: 0 });
  return load(reference.id, games);
}

export const surname = (name: string) => name.split(",")[0] ?? name;

/** "New York USA" is stored with the country code; the place is enough here. */
export const place = (site: string) => site.replace(/\s[A-Z]{3}$/, "").replace(/^\?$/, "");

export const scoreText = (result: string) => ({ "1-0": "1–0", "0-1": "0–1", "1/2-1/2": "½–½" })[result] ?? "";

/** "24.Rxd4" or "17…Be6" for the move that ends at half-move `ply` of a game from the start position. */
export const moveLabel = (ply: number) => `${Math.ceil(ply / 2)}${ply % 2 ? "." : "…"}`;
