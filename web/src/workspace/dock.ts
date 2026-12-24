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
  /** Several boards are in sight, so windows say which one they follow. */
  numbered: boolean;
}
export const view = createStore<View>({ page: "workspace", detached: 0, dragging: null, blocked: [], numbered: false });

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

const paramsOf = (params: object | undefined) => params as PanelParams | undefined;

/** The boards that have a window in this layout, the visible ones first. */
export function shownBoards(): number[] {
  const windows = dock?.panels.filter((p) => paramsOf(p.params)?.kind === "board") ?? [];
  const inFront = windows.filter((p) => p.group.activePanel === p);
  return [...new Set([...inFront, ...windows].flatMap((p) => paramsOf(p.params)?.board ?? []))];
}
/** The board of a game against an engine. */
export const isPlayBoard = (board: number) => !!dock?.panels.some((p) => paramsOf(p.params)?.kind === "play" && paramsOf(p.params)?.board === board);

/** The layouts that come with the program use boards 1 to 4. */
const RESERVED = 4;
/** The lowest number whose board is not in use: closed boards without unsaved moves are free again. */
export function nextBoard(): number {
  const { boards: all } = state.get();
  const shown = new Set(shownBoards());
  let n = 1;
  while (shown.has(n) || all[n]?.dirty || (n <= RESERVED && all[n])) n++;
  return n;
}

/** Windows that belong to one of the boards `from` follow board `to` from now on. Games against an engine stay. */
function follow(from: ReadonlySet<number>, to: number) {
  for (const p of dock?.panels ?? []) {
    const params = paramsOf(p.params);
    if (!params || params.board === undefined || params.kind === "board" || params.kind === "play") continue;
    if (from.has(params.board)) p.api.updateParameters({ ...params, board: to });
  }
}

/**
 * Boards that are tabs of one place share the windows around them: whichever is in front, those windows show it. Boards
 * side by side keep their own.
 */
export function boardInFront(panel: IDockviewPanel | undefined) {
  const params = paramsOf(panel?.params);
  if (!panel || params?.board === undefined) return;
  if (params.kind === "board") {
    const behind = panel.group.panels.flatMap((p) => (p !== panel && paramsOf(p.params)?.kind === "board" ? (paramsOf(p.params)?.board ?? []) : []));
    follow(new Set(behind), params.board);
  }
  boards.activate(params.board);
}

/** The windows of a closed board go to the one that is left. */
export function boardClosed(panel: IDockviewPanel) {
  const params = paramsOf(panel.params);
  if (params?.kind !== "board" || params.board === undefined) return;
  const [left] = shownBoards();
  if (left === undefined || boardPanel(params.board)) return;
  follow(new Set([params.board]), left);
  if (state.get().active === params.board) boards.activate(left);
}

/** Whether more than one board can be meant right now. */
export function countBoards() {
  const meant = new Set<number>();
  for (const p of dock?.panels ?? []) {
    const params = paramsOf(p.params);
    if (params?.board === undefined || (params.kind === "board" && p.group.activePanel !== p)) continue;
    meant.add(params.board);
  }
  const numbered = meant.size > 1;
  if (view.get().numbered !== numbered) view.set({ numbered });
}

/** After a change of the layout the keys must not move a board that is out of sight. */
export function activateShown() {
  const shown = shownBoards();
  if (shown[0] !== undefined && !shown.includes(state.get().active)) boards.activate(shown[0]);
}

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
      if (known) {
        known.api.setActive();
        return boardInFront(known);
      }
      if (!state.get().boards[board]) boards.create(board);
    }
    // A new board joins the current one.
    const neighbour = (kind === "board" ? boardPanel(state.get().active) : undefined) ?? same.at(-1) ?? (kind === "board" ? undefined : dock.activePanel) ?? dock.activePanel;
    const added = dock.addPanel({
      id: newId(kind),
      component: "panel",
      params,
      ...(neighbour ? { position: { referencePanel: neighbour, direction: "within" } } : {}),
    });
    if (kind === "board") boardInFront(added);
  });
}

/** The table of games needs room for its columns and filters; opening a game brings the other windows back. */
export function openTable() {
  openPanel("games");
  inWorkspace(() => {
    const table = dock?.panels.find((p) => paramsOf(p.params)?.kind === "games");
    if (table && table.api.location.type === "grid" && (table.api.width < 760 || table.api.height < 460)) table.api.maximize();
  });
}
export const leaveTable = () => {
  if (dock?.hasMaximizedGroup()) dock.exitMaximizedGroup();
};

export const addWindow = (kind: PanelKind) => openPanel(kind, kind === "explorer" ? { source: "broadcasts" } : {});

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
