// The user's repertoires. One of them is selected, for the repertoire window and for the training alike.
import { useEffect } from "react";
import { ApiError } from "./api";
import { backend } from "./backend";
import { LINES, type Side, beyond, containsTree, follow, lineTo, readBook, showsLines, withOwn } from "./book";
import { bookPgn, fileNames } from "./book-files";
import { type Tree, header, toPgn } from "./game";
import { type Board, state } from "./state";
import { createStore } from "./store";
import { zip } from "./zip";

export interface BookInfo {
  id: number;
  name: string;
  side: Side;
  /** Goes up with every change, so that two browsers do not overwrite each other. */
  revision: number;
}
export interface Book extends BookInfo {
  tree: Tree;
}
interface Books {
  /** Missing until loaded. */
  list?: BookInfo[];
  /** The selected repertoire with its moves; missing if there is none or while it loads. */
  book?: Book;
  selected: number | null;
  error: Error | null;
}
export const books = createStore<Books>({ selected: null, error: null });

async function request(path: string, method = "GET", value?: unknown): Promise<Response> {
  const response = await backend(path, value === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
  if (response.ok) return response;
  const body: unknown = await response.json().catch(() => null);
  throw new ApiError(body && typeof body === "object" && "error" in body ? String(body.error) : response.statusText);
}

/** The repertoire the boards were last matched with; `books` has none while another one loads. */
let shown: Book | undefined;

/**
 * Boards that show a repertoire always show the selected one, in the position they were in as far as it is known there.
 * A board with own moves that no repertoire has keeps them, together with the repertoire they belong to. With `keep`, moves
 * that have just left the repertoire stay on the board as own ones.
 */
function matchBoards(next: Book, keep = false) {
  const previous = shown;
  shown = next;
  const match = (board: Board): Board => {
    const { tree, path, book, dirty } = board;
    // Boards from before they knew their repertoire have only its name as their event.
    if (board.stored !== undefined || !showsLines(tree) || (book === undefined && header(tree, "Event") !== LINES)) return board;
    const before = previous && book === previous.id ? previous : undefined;
    const saved = containsTree(next.tree, tree) || (!keep && (!dirty || (!!before && containsTree(before.tree, tree))));
    if (!saved && book !== next.id) return board;
    // The user may have turned the board, which only another repertoire or colour undoes.
    const turned = book !== next.id || (previous?.id === next.id && previous.side !== next.side);
    // What was removed from the repertoire does not come back as an own move.
    const own = before && !keep ? beyond(tree, [], before.tree).tree : tree;
    const now = saved ? { ...next.tree, headers: { Event: LINES } } : withOwn(next.tree, own);
    return { ...board, tree: now, path: follow(now, lineTo(tree, path)), book: next.id, dirty: !saved, flipped: turned ? next.side === "black" : board.flipped };
  };
  state.set((s) => {
    const boards = Object.fromEntries(Object.entries(s.boards).map(([id, b]) => [id, match(b)]));
    return Object.keys(boards).some((id) => boards[id] !== s.boards[Number(id)]) ? { boards } : {};
  });
}

/** A repertoire with its moves, without selecting it. */
export async function fetchBook(id: number): Promise<Book> {
  const { name, side, revision, pgn } = (await (await request(`/books/${id}`)).json()) as BookInfo & { pgn: string };
  return { id, name, side, revision, tree: readBook(pgn).tree };
}

const SELECTED = "/settings/repertoire-selected";
let loading: Promise<void> | undefined;

async function read(wanted?: number) {
  const [list, saved] = (await Promise.all([request("/books").then((r) => r.json()), request(SELECTED).then((r) => r.json())])) as [BookInfo[], number | null];
  const id = [wanted, books.get().selected, saved].find((n) => list.some((b) => b.id === n)) ?? list[0]?.id ?? null;
  books.set({ list, selected: id, error: null, ...(books.get().book?.id !== id && { book: undefined }) });
  if (id === null) return;
  const next = await fetchBook(id);
  // Another one may have been selected meanwhile.
  if (books.get().selected !== id) return;
  books.set({ book: next });
  matchBoards(next);
}

export function loadBooks(wanted?: number): Promise<void> {
  const work = read(wanted).catch((e: unknown) => books.set({ error: e instanceof Error ? e : new Error(String(e)) }));
  loading = work;
  return work;
}

/** The repertoires, loaded on first use. */
export function useBooks(): Books {
  useEffect(() => {
    if (!loading) void loadBooks();
  }, []);
  return books.use((s) => s);
}

export async function selectBook(id: number) {
  books.set({ selected: id });
  await loadBooks(id);
  await request(SELECTED, "PUT", id);
}

export async function createBook(name: string, side: Side, tree: Tree) {
  await selectBook(await store(name, side, tree));
}

const store = async (name: string, side: Side, tree: Tree) => ((await (await request("/books", "POST", { name, side, pgn: toPgn(tree) })).json()) as { id: number }).id;

/** Creates several and selects the first one. Returns the names of those that could not be stored. */
export async function createBooks(all: { name: string; side: Side; tree: Tree }[]): Promise<string[]> {
  const ids: number[] = [];
  const failed: string[] = [];
  for (const { name, side, tree } of all) {
    try {
      ids.push(await store(name, side, tree));
    } catch (e) {
      console.error(e);
      failed.push(name);
    }
  }
  if (ids[0] !== undefined) await selectBook(ids[0]);
  return failed;
}

/** All repertoires as PGN files in one archive; how many there were. */
export async function exportBooks(): Promise<{ count: number; archive: Blob }> {
  const list = (await (await request("/books")).json()) as BookInfo[];
  const names = fileNames(list.map((b) => b.name));
  const files: { name: string; text: string }[] = [];
  for (const [i, { id }] of list.entries()) files.push({ name: names[i]!, text: bookPgn(await fetchBook(id)) });
  return { count: files.length, archive: await zip(files) };
}

/** Changes the given repertoire, and the boards that show it. If it was changed elsewhere meanwhile, nothing is overwritten and the new state is loaded. */
export async function changeBook(book: Book, change: { name?: string; side?: Side; tree?: Tree }, keep = false) {
  const next = { ...book, ...change };
  try {
    const { revision } = (await (await request(`/books/${book.id}`, "PUT", { name: next.name, side: next.side, pgn: toPgn(next.tree), revision: book.revision })).json()) as { revision: number };
    const { tree: _, ...info } = { ...next, revision };
    books.set((s) => ({ list: s.list?.map((b) => (b.id === book.id ? info : b)), ...(s.selected === book.id && { book: { ...next, revision } }) }));
    if (books.get().selected === book.id) matchBoards({ ...next, revision }, keep);
  } catch (e) {
    void loadBooks();
    throw e;
  }
}

export async function deleteBook(id: number) {
  await request(`/books/${id}`, "DELETE");
  if (books.get().selected === id) books.set({ selected: null, book: undefined });
  await loadBooks();
}
