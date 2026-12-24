import { expect, it } from "vitest";
import { folderFor } from "./save-folder";

const folder = (id: number, name: string, sample = false) => ({ id, name, parent: null, games: 0, sample });

it("keeps training games apart from the others, in every language", () => {
  const german = [folder(1, "Trainingspartien"), folder(2, "Vereinsliga")];
  expect([folderFor(german, true), folderFor(german, false)]).toEqual([1, 2]);
  expect(folderFor([folder(3, "My games"), folder(4, "training games")], true)).toBe(4);
  expect(folderFor([folder(3, "My games")], true)).toBeUndefined();
  expect(folderFor([folder(5, "Classics", true), folder(6, "Club")], false)).toBe(6);
  expect(folderFor([], false)).toBeUndefined();
});
