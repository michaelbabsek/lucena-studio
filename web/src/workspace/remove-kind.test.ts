import type { SerializedDockview } from "dockview-react";
import { expect, it } from "vitest";
import { outline } from "./outline";
import { withoutKind } from "./remove-kind";

const leaf = (size: number, id: string, ...views: string[]) => ({ type: "leaf", size, data: { id, views, activeView: views.at(-1) } });
const branch = (size: number, ...data: object[]) => ({ type: "branch", size, data });
const layout = (root: object, kinds: Record<string, string>, extra: object = {}) =>
  ({
    grid: { root, width: 1000, height: 800, orientation: "HORIZONTAL" },
    panels: Object.fromEntries(Object.entries(kinds).map(([id, kind]) => [id, { id, params: { kind } }])),
    activeGroup: "2",
    ...extra,
  }) as unknown as SerializedDockview;

it("takes the window out and gives its space to the others", () => {
  const json = layout(branch(800, leaf(500, "1", "a"), branch(500, leaf(400, "2", "gone"), leaf(400, "3", "b", "gone2"))), { a: "board", b: "players", gone: "old", gone2: "old" });
  const now = withoutKind(json, "old");
  expect(now?.grid.root).toEqual(branch(800, leaf(500, "1", "a"), branch(500, leaf(800, "3", "b"))));
  expect(Object.keys(now?.panels ?? {})).toEqual(["a", "b"]);
  expect(now?.activeGroup).toBeUndefined();
  expect(() => outline(now as SerializedDockview)).not.toThrow();
});

it("leaves other layouts alone and gives up one that has nothing else", () => {
  const json = layout(branch(800, leaf(1000, "1", "a")), { a: "board" });
  expect(withoutKind(json, "old")).toBe(json);
  expect(withoutKind(json, "board")).toBeUndefined();
});

it("closes detached and floating windows with the place they came from", () => {
  const grid = branch(800, leaf(1000, "1", "a"), leaf(0, "place"), leaf(0, "other"));
  const json = layout(grid, { a: "board", b: "engine", gone: "old", gone2: "old" }, {
    floatingGroups: [{ data: { id: "5", views: ["gone"] }, position: {} }, { grid: { root: branch(1, leaf(1, "6", "gone2"), leaf(1, "7", "b")) }, position: {} }],
    popoutGroups: [{ data: { id: "8", views: ["gone"] }, gridReferenceGroup: "place", position: null }],
  });
  const now = withoutKind(json, "old");
  expect(now?.popoutGroups).toEqual([]);
  expect(now?.floatingGroups).toEqual([{ grid: { root: branch(1, leaf(2, "7", "b")) }, position: {} }]);
  expect(now?.grid.root).toEqual({ ...branch(800, leaf(1000, "1", "a"), { type: "leaf", size: 0, data: { id: "other", views: [], activeView: undefined } }) });
});
