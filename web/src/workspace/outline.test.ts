import type { SerializedDockview } from "dockview-react";
import { expect, it } from "vitest";
import { outline, sameOutline } from "./outline";

const layout = (sizes: [number, number], params: object = {}, views = ["b"]) =>
  ({
    grid: { root: { type: "branch", data: [{ type: "leaf", size: sizes[0], data: { views: ["a"] } }, { type: "leaf", size: sizes[1], data: { views } }] }, width: 1000, height: 800, orientation: "HORIZONTAL" },
    panels: { a: { id: "a", params: { kind: "board", board: 1 } }, b: { id: "b", params: { kind: "engine", engine: "stockfish", board: 1, running: true, ...params } } },
  }) as unknown as SerializedDockview;
const same = (a: SerializedDockview, b: SerializedDockview) => sameOutline(outline(a), outline(b));

it("ignores the size of the browser window, but not a moved divider", () => {
  expect(same(layout([400, 600]), layout([601, 899]))).toBe(true);
  expect(same(layout([400, 600]), layout([450, 550]))).toBe(false);
});

it("ignores a paused engine and inner state, but not another engine", () => {
  expect(same(layout([400, 600]), layout([400, 600], { running: false, options: { tab: "x" } }))).toBe(true);
  expect(same(layout([400, 600]), layout([400, 600], { engine: "lc0" }))).toBe(false);
});

it("notices closed windows", () => {
  expect(same(layout([400, 600]), layout([400, 600], {}, []))).toBe(false);
});
