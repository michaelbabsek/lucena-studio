// Access to the docking area from anywhere: menus, panels, the start page and the command palette.
import type { DockviewApi } from "dockview-react";
import { boards, state } from "@/lib/state";
import { createStore } from "@/lib/store";
import { LINKED, type PanelKind, type PanelParams } from "@/panels/types";

export const view = createStore<{ page: "home" | "workspace"; detached: number }>({ page: "home", detached: 0 });

let dock: DockviewApi | null = null;
/** Work that was requested before the docking area existed. */
let waiting: (() => void)[] = [];
export const setDock = (api: DockviewApi | null) => {
  dock = api;
  if (!api) return;
  const work = waiting;
  waiting = [];
  for (const run of work) run();
};
export const getDock = () => dock;

/** Shows the workspace and runs `work` as soon as it is there. */
export function inWorkspace(work: () => void) {
  view.set({ page: "workspace" });
  if (dock) work();
  else waiting.push(work);
}

export const newId = (kind: PanelKind) => `${kind}-${crypto.randomUUID().slice(0, 8)}`;

export function nextBoard(): number {
  const used = new Set(Object.keys(state.get().boards).map(Number));
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

const paramsOf = (params: object | undefined) => params as PanelParams | undefined;
export const boardPanel = (board: number) =>
  dock?.panels.find((p) => paramsOf(p.params)?.kind === "board" && paramsOf(p.params)?.board === board);

/**
 * Opens a window, or focuses the one that already shows the same thing. Engines and boards always open anew.
 * New windows join a group of the same kind, otherwise the active one.
 */
export function openPanel(kind: PanelKind, extra: Partial<PanelParams> = {}) {
  inWorkspace(() => {
    if (!dock) return;
    const board = extra.board ?? (kind === "board" ? nextBoard() : state.get().active);
    const params: PanelParams = { kind, ...(LINKED.has(kind) ? { board } : {}), ...extra };
    const same = dock.panels.filter((p) => paramsOf(p.params)?.kind === kind);
    if (kind !== "engine" && kind !== "board") {
      const known = same.find((p) => !LINKED.has(kind) || paramsOf(p.params)?.board === board);
      if (known) {
        if (extra.options || extra.source) known.api.updateParameters(params);
        return known.api.setActive();
      }
    }
    if (kind === "board") {
      const known = boardPanel(board);
      if (known) return known.api.setActive();
      if (!state.get().boards[board]) boards.create(board);
    }
    const neighbour = same.at(-1) ?? (kind === "board" ? undefined : dock.activePanel) ?? dock.activePanel;
    dock.addPanel({
      id: newId(kind),
      component: "panel",
      params,
      ...(neighbour ? { position: { referencePanel: neighbour, direction: "within" } } : {}),
    });
  });
}
