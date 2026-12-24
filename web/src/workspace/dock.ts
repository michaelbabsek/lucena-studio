// Access to the docking area from anywhere: menus, panels, the start page and the command palette.
import type { DockviewApi, DockviewGroupPanel, IDockviewPanel } from "dockview-react";
import { text } from "@/lib/i18n";
import { boards, notify, state } from "@/lib/state";
import { createStore } from "@/lib/store";
import { LINKED, type PanelKind, type PanelParams } from "@/panels/types";

/** A window that was detached before the page was loaded again; the browser only opens it after a click. */
export interface Blocked {
  panel: string;
  position?: Box;
}
interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
interface View {
  page: "home" | "workspace";
  detached: number;
  /** A window is being dragged by its tab. */
  dragging: IDockviewPanel | DockviewGroupPanel | null;
  blocked: Blocked[];
}
const PAGE = "lucena.page";
/** Loading the page again stays where the user was; a new browser tab begins with the start page. */
const firstPage = () => (sessionStorage.getItem(PAGE) === "workspace" ? "workspace" : "home");
export const view = createStore<View>({ page: firstPage(), detached: 0, dragging: null, blocked: [] });
view.subscribe(() => sessionStorage.setItem(PAGE, view.get().page));

let dock: DockviewApi | null = null;
/** Work that was requested before the docking area existed. */
let waiting: (() => void)[] = [];
export const setDock = (api: DockviewApi | null) => {
  dock = api;
};
/** Comes after the layout is on screen, which would otherwise replace the windows opened here. */
export function runWaiting() {
  const work = waiting;
  waiting = [];
  for (const run of work) run();
}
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

export const addWindow = (kind: PanelKind) => openPanel(kind, kind === "explorer" || kind === "atlas" ? { source: "broadcasts" } : {});

/** Moves a window with all tabs of its group, or a single one, into its own browser window. */
export async function detach(item: IDockviewPanel | DockviewGroupPanel, position?: Box) {
  const opened = await dock?.addPopoutGroup(item, { popoutUrl: "/popout.html", ...(position && { position }) });
  if (opened === false) notify(text("workspace.popupBlocked"), true);
}

/** Lets a window float at a useful size in the upper middle; several of them are staggered. */
export function float(panel: IDockviewPanel) {
  if (!dock) return;
  const { width, height } = panel.api;
  const size = { width: Math.min(Math.max(width, 340), 640), height: Math.min(Math.max(height, 300), 520) };
  const [x, y] = [(dock.width - size.width) / 2, (dock.height - size.height) / 3].map(Math.round) as [number, number];
  const moved = dock.groups.filter((g) => g.api.location.type === "floating").length;
  dock.addFloatingGroup(panel, { ...size, x: x + moved * 28, y: y + moved * 28 });
}

export function dockAtEdge(panel: IDockviewPanel, direction: "left" | "right" | "above" | "below") {
  const group = dock?.addGroup({ direction });
  if (group) panel.api.moveTo({ group });
}

export async function reopenDetached() {
  const { blocked } = view.get();
  view.set({ blocked: [] });
  for (const { panel, position } of blocked) {
    const found = dock?.getPanel(panel);
    if (found) await detach(found.group, position);
  }
}

function focus(panel: IDockviewPanel | undefined) {
  if (!panel) return;
  panel.api.setActive();
  const inside = panel.view.content.element;
  const target = inside.querySelector<HTMLElement>("[data-window]") ?? inside;
  target.ownerDocument.defaultView?.focus();
  target.focus({ preventScroll: true });
}
const cycle = <T>(list: T[], current: T | undefined, by: number): T | undefined =>
  list[((current === undefined ? -1 : list.indexOf(current)) + by + list.length) % list.length];

export function focusGroup(by: 1 | -1) {
  if (!dock) return;
  const groups = dock.groups.filter((g) => g.activePanel && g.api.isVisible);
  focus(cycle(groups, dock.activeGroup, by)?.activePanel);
}
export function focusTab(by: 1 | -1) {
  const group = dock?.activeGroup;
  if (group) focus(cycle(group.panels, group.activePanel, by));
}
