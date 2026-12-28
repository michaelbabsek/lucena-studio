// Access to the docking area from anywhere: menus, panels and the command palette.
import type { DockviewApi, DockviewGroupPanel, IDockviewPanel } from "dockview-react";
import { text } from "@/lib/i18n";
import { boards, notify, state } from "@/lib/state";
import { createStore } from "@/lib/store";
import { LINKED, type PanelKind, type PanelParams } from "@/panels/types";
import { boardsElsewhere } from "./session";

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
  detached: number;
  /** A window is being dragged by its tab. */
  dragging: IDockviewPanel | DockviewGroupPanel | null;
  blocked: Blocked[];
  /** Several boards are in sight, so windows say which one they follow. */
  numbered: boolean;
  /** Every board that a window of this layout belongs to, in the order of their numbers. */
  meant: number[];
  /** Those of them that have a window. */
  shown: number[];
}
export const view = createStore<View>({ detached: 0, dragging: null, blocked: [], numbered: false, meant: [], shown: [] });

/**
 * The number that the user reads. Boards are kept under numbers of their own, which leave gaps when boards are closed or
 * belong to other layouts; the ones on screen are always counted from 1.
 */
const numberIn = (meant: number[], board: number) => (meant.indexOf(board) + 1 || meant.length + 1);
export const boardNumber = (board: number) => numberIn(view.get().meant, board);
export const useBoardNumber = (board: number) => view.use((s) => numberIn(s.meant, board));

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

/** Runs `work` as soon as the docking area is there. */
export function inWorkspace(work: () => void) {
  if (dock) work();
  else waiting.push(work);
}

export const newId = (kind: PanelKind) => `${kind}-${crypto.randomUUID().slice(0, 8)}`;

const paramsOf = (params: object | undefined) => params as PanelParams | undefined;

/** A window about one player does not stand for its kind: the game table shows what is chosen in the file explorer. */
const isCommon = (p: IDockviewPanel) => paramsOf(p.params)?.options?.who === undefined;

/** The boards that have a window in this layout, the visible ones first. */
export function shownBoards(): number[] {
  const windows = dock?.panels.filter((p) => paramsOf(p.params)?.kind === "board") ?? [];
  const inFront = windows.filter((p) => p.group.activePanel === p);
  return [...new Set([...inFront, ...windows].flatMap((p) => paramsOf(p.params)?.board ?? []))];
}
/** The board of a game against an engine. */
export const isPlayBoard = (board: number) => !!dock?.panels.some((p) => paramsOf(p.params)?.kind === "play" && paramsOf(p.params)?.board === board);

/** The boards of the layouts that come with the program. */
const RESERVED: ReadonlySet<number> = new Set([1, 4]);
/** All boards that windows of this layout belong to. */
const meantBoards = () => [...new Set((dock?.panels ?? []).flatMap((p) => paramsOf(p.params)?.board ?? []))].sort((a, b) => a - b);

/**
 * A board that is not in use, here or in another layout. It comes after the ones of this layout, so that their numbers on
 * screen stay. Closed boards without unsaved moves are free again.
 */
export function nextBoard(): number {
  const { boards: all } = state.get();
  const used = new Set(boardsElsewhere());
  let n = (meantBoards().at(-1) ?? 0) + 1;
  while (used.has(n) || all[n]?.dirty || (RESERVED.has(n) && all[n])) n++;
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

/** Windows whose board was closed belong to board `to` from now on. A game against an engine keeps its windows. */
function adopt(to: number) {
  const shown = shownBoards();
  follow(new Set(meantBoards().filter((b) => !shown.includes(b) && !isPlayBoard(b))), to);
}

/**
 * Boards that are tabs of one place share the windows around them: whichever is in front, those windows show it. Boards
 * side by side keep their own.
 */
export function boardInFront(panel: IDockviewPanel | undefined) {
  const params = paramsOf(panel?.params);
  if (!panel || params?.board === undefined) return;
  if (params.kind === "board") {
    // Before the windows move: they stop working for a board that has no window.
    countBoards();
    const behind = panel.group.panels.flatMap((p) => (p !== panel && paramsOf(p.params)?.kind === "board" ? (paramsOf(p.params)?.board ?? []) : []));
    follow(new Set(behind), params.board);
    adopt(params.board);
    countBoards();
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

const equal = (a: number[], b: number[]) => a.length === b.length && a.every((n, i) => n === b[i]);

/** Notes which boards there are, and whether more than one can be meant right now. */
export function countBoards() {
  const meant = new Set<number>();
  for (const p of dock?.panels ?? []) {
    const params = paramsOf(p.params);
    if (params?.board === undefined || (params.kind === "board" && p.group.activePanel !== p)) continue;
    meant.add(params.board);
  }
  const numbered = meant.size > 1;
  const now = view.get();
  if (now.numbered !== numbered) view.set({ numbered });
  const [all, shown] = [meantBoards(), shownBoards().sort((a, b) => a - b)];
  if (!equal(now.meant, all)) view.set({ meant: all });
  if (!equal(now.shown, shown)) view.set({ shown });
}

/** After a change of the layout neither the keys nor a window may work on a board that is out of sight. */
export function activateShown() {
  const shown = shownBoards();
  if (shown[0] !== undefined) adopt(shown[0]);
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
    // A game against an engine whose board was closed gets that one back.
    const lost = kind === "board" ? dock.panels.map((p) => paramsOf(p.params)).find((p) => p?.kind === "play" && p.board !== undefined && !boardPanel(p.board))?.board : undefined;
    const board = extra.board ?? (kind === "board" ? (lost ?? nextBoard()) : state.get().active);
    const params: PanelParams = { kind, ...(LINKED.has(kind) ? { board } : {}), ...extra };
    const same = dock.panels.filter((p) => paramsOf(p.params)?.kind === kind);
    if (kind !== "engine" && kind !== "board") {
      const known = same.find((p) => (LINKED.has(kind) ? paramsOf(p.params)?.board === board : isCommon(p)));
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
      // A free number may still hold the game of a board that was closed.
      if (extra.board === undefined && lost === undefined) boards.clear(board);
      else boards.create(board);
    }
    // A new board joins the current one.
    const neighbour = (kind === "board" ? boardPanel(state.get().active) : undefined) ?? same.at(-1) ?? (kind === "board" ? undefined : dock.activePanel) ?? dock.activePanel;
    // Without any board it takes its place beside the moves instead of covering them.
    const beside = kind === "board" && !same.length ? dock.panels.find((p) => ["notation", "play"].includes(paramsOf(p.params)?.kind ?? "") && p.api.location.type === "grid") : undefined;
    const added = dock.addPanel({
      id: newId(kind),
      component: "panel",
      params,
      ...(beside ? { position: { referencePanel: beside, direction: "left" } } : neighbour ? { position: { referencePanel: neighbour, direction: "within" } } : {}),
    });
    if (kind === "board") boardInFront(added);
  });
}

/** The table of games needs room for its columns and filters; opening a game brings the other windows back. */
export function openTable() {
  openPanel("games");
  inWorkspace(() => {
    const table = dock?.panels.find((p) => paramsOf(p.params)?.kind === "games" && isCommon(p));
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
