import { beforeEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { emptyTree, parseGame, toPgn } from "@/lib/game";
import { people } from "@/lib/people";
import { type Board, state } from "@/lib/state";
import { arrived } from "./arrived";

const nothing = { changed: false, games: [], removed: [], books: false, settings: [], copies: 0, unreadable: 0 };
const board = (moves: string, more: Partial<Board> = {}): Board => ({ tree: parseGame(`${moves} *`), path: [0, 0], flipped: false, dirty: false, ...more });

beforeEach(() => state.set({ revision: 0 }));

it("shows the new version of a game and keeps unsaved moves out of it", async () => {
  vi.spyOn(api, "pgn").mockResolvedValue("1. d4 d5 2. c4 *");
  state.set({ boards: { 1: board("1. d4 d5", { stored: 5 }), 2: board("1. e4 e5", { stored: 5, dirty: true }), 3: board("1. c4 c5", { stored: 6 }) } });
  await arrived({ ...nothing, changed: true, games: [5] });
  const { boards, revision } = state.get();
  expect(toPgn(boards[1]!.tree)).toContain("2. c4");
  expect(boards[1]).toMatchObject({ stored: 5, path: [0, 0], dirty: false });
  // Saving this one makes a new game instead of overwriting the other version.
  expect(boards[2]).toMatchObject({ stored: undefined, dirty: true });
  expect(boards[3]!.stored).toBe(6);
  expect(revision).toBe(1);
});

it("reads only the settings that are in use", async () => {
  const setting = vi.spyOn(api, "setting").mockResolvedValue([{ who: [{ source: "mine", name: "Anna" }], pinned: true, seen: 1 }]);
  await arrived({ ...nothing, settings: ["people", "level"] });
  expect(setting).not.toHaveBeenCalled();
  people.set({ loaded: true });
  await arrived({ ...nothing, settings: ["people"] });
  expect(people.get().list[0]!.pinned).toBe(true);
});

it("does nothing without a change", async () => {
  state.set({ boards: { 1: { tree: emptyTree(), path: [], flipped: false, dirty: false } } });
  await arrived(nothing);
  expect(state.get().revision).toBe(0);
});
