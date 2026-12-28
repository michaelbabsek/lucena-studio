import { beforeEach, expect, it, vi } from "vitest";
import { LINES, beyond, readBook, withOwn } from "./book";
import { books, changeBook, selectBook } from "./books";
import { type Tree, emptyTree, nodeAt, parseGame, play, toPgn } from "./game";
import { boardOf, boards, state } from "./state";

const WHITE = "1. e4 e5 (1... c5 2. Nf3 d6) 2. Nf3 Nc6 *";
const BLACK = "1. e4 c5 2. Nf3 e6 *";
let stored: Record<number, { id: number; name: string; side: string; pgn: string; revision: number }>;

beforeEach(() => {
  stored = { 1: { id: 1, name: "A", side: "white", pgn: WHITE, revision: 1 }, 2: { id: 2, name: "B", side: "black", pgn: BLACK, revision: 1 } };
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } });
    if (url.endsWith("/books")) return json(Object.values(stored));
    if (url.includes("/settings/")) return json(null);
    const id = Number(url.split("/").at(-1));
    if (init?.method !== "PUT") return json(stored[id]);
    stored[id] = { ...stored[id]!, ...(JSON.parse(String(init.body)) as object), revision: stored[id]!.revision + 1 };
    return json({ revision: stored[id].revision });
  });
});

const sans = (tree: Tree, path: readonly number[]) => path.map((_, i) => nodeAt(tree, path.slice(0, i + 1))?.san);
const here = () => sans(boardOf(1).tree, boardOf(1).path);
/** Shows repertoire A after the given moves. */
async function showA(...ucis: string[]) {
  await selectBook(1);
  boards.load(1, { ...books.get().book!.tree, headers: { Event: LINES } }, { book: 1, flipped: false });
  boards.play(1, ...ucis);
}

it("shows the selected repertoire on the board, at the last position both know", async () => {
  await showA("e2e4", "c7c5", "g1f3", "d7d6");
  expect(boardOf(1).dirty).toBe(false);
  await selectBook(2);
  expect(boardOf(1)).toMatchObject({ book: 2, flipped: true, dirty: false });
  expect(here()).toEqual(["e4", "c5", "Nf3"]);
  // Stepping on follows the new repertoire.
  boards.step(1, "next");
  expect(here()).toEqual(["e4", "c5", "Nf3", "e6"]);
  expect(boardOf(1).tree.children[0]!.children.map((n) => n.san)).toEqual(["c5"]);
});

it("leaves games and moves of one's own alone", async () => {
  await showA("e2e4", "e7e5", "f1c4");
  boards.load(2, parseGame('[White "Anna"]\n\n1. d4 d5 *'), {});
  const [own, game] = [boardOf(1), boardOf(2)];
  expect(own.dirty).toBe(true);
  await selectBook(2);
  expect([boardOf(1), boardOf(2)]).toEqual([own, game]);
  await selectBook(1);
  expect(boardOf(1)).toMatchObject({ book: 1, dirty: true });
  expect(here()).toEqual(["e4", "e5", "Bc4"]);
});

it("follows changes of the repertoire", async () => {
  await showA("e2e4", "c7c5", "g1f3");
  const full = books.get().book!;
  const { tree } = readBook("1. e4 e5 2. Nf3 Nc6 *");
  await changeBook(full, { tree });
  expect(here()).toEqual(["e4"]);
  expect(toPgn(boardOf(1).tree)).not.toContain("c5");
  // Undoing an addition keeps the line on the board, so that it can be added again.
  await changeBook(books.get().book!, { tree: full.tree });
  boards.play(1, "c7c5");
  await changeBook(books.get().book!, { tree }, true);
  expect(here()).toEqual(["e4", "c5"]);
  expect(boardOf(1).dirty).toBe(true);
});

it("stores only what a board has beyond its repertoire", () => {
  const { tree } = readBook(WHITE);
  const own = play(tree, [0, 0], "f1c4")!;
  const part = beyond(own.tree, own.path, tree);
  expect(sans(part.tree, part.path)).toEqual(["e4", "e5", "Bc4"]);
  expect(toPgn(part.tree)).not.toContain("c5");
  const whole = withOwn(tree, part.tree);
  expect(toPgn({ ...whole, headers: {} })).toBe(toPgn({ ...own.tree, headers: {} }));
  expect(beyond(tree, [], tree).tree.children).toEqual([]);
  expect(state.get().boards[9]).toBeUndefined();
  expect(withOwn(emptyTree(), own.tree).children).toEqual(own.tree.children);
});
