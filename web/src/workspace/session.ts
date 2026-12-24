// Layouts, boards and preferences, kept on the server so that every browser shows the same workspace.
import type { DockviewApi, SerializedDockview } from "dockview-react";
import { api } from "@/lib/api";
import * as game from "@/lib/game";
import { currentLanguage, languages, setLanguage, text } from "@/lib/i18n";
import { loadMe } from "@/lib/me";
import { type Board, type Origin, notify, refresh, state } from "@/lib/state";
import { createStore } from "@/lib/store";
import { modernise } from "@/lib/strength";
import type { PanelParams } from "@/panels/types";
import { activateShown, countBoards, getDock, view } from "./dock";
import { firstBoards } from "./first-boards";
import { type Outline, outline, sameOutline } from "./outline";
import { type TemplateId, templates } from "./templates";

export interface Layout {
  id: string;
  /** Own name; template layouts use the translated template name until renamed. */
  name?: string;
  template?: TemplateId;
  /** The state "Discard changes" goes back to. A template layout has none until the user saves it. */
  saved?: SerializedDockview;
  /** The state on screen, kept for the next start. */
  working?: SerializedDockview;
  /** What `working` is compared with. */
  base?: Outline;
  edited?: boolean;
}

export type Theme = "system" | "light" | "dark";
/** Something chosen in the command palette: a command by id, or a stored game with its names. */
export type Recent = { command: string } | { source: string; game: number; label: string; detail: string };
export interface Files {
  open: boolean;
  width: number;
  /** Folded folders and the order of the games. */
  options?: PanelParams["options"];
}
interface Session {
  layouts: Layout[];
  active: string;
  theme: Theme;
  recent: Recent[];
  /** The file explorer beside the windows. */
  files: Files;
  loaded: boolean;
  /** False while the server does not answer. Changes then wait in this window. */
  online: boolean;
}
interface SavedBoard {
  pgn: string;
  path: number[];
  flipped: boolean;
  stored?: number;
  origin?: Origin;
  dirty: boolean;
}
/** Raised when the layouts that come with the program have changed. */
const VERSION = 3;
interface Saved {
  version?: number;
  files?: Files;
  layouts: Layout[];
  active: string;
  theme: Theme;
  recent?: Recent[];
  language: string;
  boards: Record<number, SavedBoard>;
  activeBoard: number;
}

const initial = (): Layout[] => (Object.keys(templates) as TemplateId[]).map((id) => ({ id, template: id }));
export const session = createStore<Session>({ layouts: initial(), active: "analyse", theme: "system", recent: [], files: { open: true, width: 300 }, loaded: false, online: true });

export const layoutName = (layout: Layout, t = text) =>
  layout.name ?? (layout.template ? t(templates[layout.template].name) : layout.id);

let timer: ReturnType<typeof setTimeout> | undefined;
let pending = false;
/** The page is closing: detached windows go away now, which is no change by the user. */
let leaving = false;

/** Saves soon; several changes in a row become one request. */
export function touch() {
  if (!session.get().loaded) return;
  pending = true;
  clearTimeout(timer);
  timer = setTimeout(save, 600);
}

function snapshot(): Saved {
  const { layouts, active, theme, recent, files } = session.get();
  const { boards, active: activeBoard } = state.get();
  const pack = (b: Board): SavedBoard => ({ pgn: game.toPgn(b.tree), path: [...b.path], flipped: b.flipped, stored: b.stored, origin: b.origin, dirty: b.dirty });
  return {
    version: VERSION,
    files,
    layouts,
    active,
    theme,
    recent,
    language: currentLanguage(),
    activeBoard,
    boards: Object.fromEntries(Object.entries(boards).map(([id, b]) => [id, pack(b)])),
  };
}

async function save() {
  pending = false;
  try {
    await api.saveSetting("workspace", snapshot());
    if (!session.get().online) reconnected();
  } catch {
    pending = true;
    session.set({ online: false });
    timer = setTimeout(save, 3000);
  }
}

function reconnected() {
  session.set({ online: true });
  refresh();
  notify(text("workspace.online"));
}

/** A closing page can only finish small requests that are marked to outlive it. */
const KEEPALIVE_LIMIT = 60_000;
function leave() {
  leaving = true;
  // Closing can still be cancelled in a dialog of the browser.
  setTimeout(() => (leaving = false), 1000);
  if (!pending) return;
  clearTimeout(timer);
  const body = JSON.stringify(snapshot());
  const size = new Blob([body]).size;
  void fetch("/api/settings/workspace", { method: "PUT", headers: { "content-type": "application/json" }, body, keepalive: size < KEEPALIVE_LIMIT }).catch(() => undefined);
}

/** Only the languages the app has; the first start follows the browser. */
const browserLanguage = () => navigator.languages.map((l) => l.split("-")[0] ?? "").find((l) => l in languages) ?? "en";

export async function load() {
  let saved: Saved | null;
  try {
    [saved] = await Promise.all([api.setting<Saved>("workspace"), loadMe()]);
  } catch {
    // Starting without the saved workspace would overwrite it later, so wait for the server instead.
    session.set({ online: false });
    setTimeout(load, 1500);
    return;
  }
  if (saved) {
    const boards: Record<number, Board> = {};
    for (const [id, b] of Object.entries(saved.boards)) {
      const tree = game.parseGame(b.pgn);
      boards[Number(id)] = { tree, path: game.nodeAt(tree, b.path) ? b.path : [], flipped: b.flipped, stored: b.stored, origin: b.origin, dirty: b.dirty };
    }
    if (Object.keys(boards).length) state.set({ boards, active: saved.activeBoard });
    setLanguage(saved.language);
    const version = saved.version ?? 1;
    // Supplied layouts that were never saved by the user were rebuilt for version 2; version 3 only replaced a network.
    const renew = (l: Layout): Layout => {
      if (version < 2 && l.template && !l.saved) return { id: l.id, name: l.name, template: l.template };
      return version < 3 ? modernise(l) : l;
    };
    session.set((s) => ({ layouts: saved?.layouts.length ? saved.layouts.map(renew) : initial(), active: saved?.active ?? s.active, theme: saved?.theme ?? s.theme, recent: saved?.recent ?? [], files: saved?.files ?? s.files }));
  } else {
    setLanguage(browserLanguage());
    state.set({ boards: await firstBoards() });
  }
  applyTheme(session.get().theme);
  session.set({ loaded: true, online: true });
  state.subscribe(watchBoards());
  // Registered before Dockview's own listener, which puts detached windows back.
  window.addEventListener("beforeunload", leave);
}

function watchBoards() {
  let { boards, active } = state.get();
  return () => {
    const now = state.get();
    if (now.boards === boards && now.active === active) return;
    ({ boards, active } = now);
    touch();
  };
}

export function applyTheme(theme: Theme) {
  const documents = [document, ...(getDock()?.getPopouts().map((p) => p.window.document) ?? [])];
  for (const d of documents) {
    if (theme === "system") delete d.documentElement.dataset.theme;
    else d.documentElement.dataset.theme = theme;
  }
}
export function setTheme(theme: Theme) {
  session.set({ theme });
  applyTheme(theme);
  touch();
}
export function changeLanguage(language: string) {
  setLanguage(language);
  touch();
}

export function remember(entry: Recent) {
  const key = (r: Recent) => ("command" in r ? r.command : `${r.source}/${r.game}`);
  session.set((s) => ({ recent: [entry, ...s.recent.filter((r) => key(r) !== key(entry))].slice(0, 6) }));
  touch();
}

const change = (id: string, update: Partial<Layout>) => {
  session.set((s) => ({ layouts: s.layouts.map((l) => (l.id === id ? { ...l, ...update } : l)) }));
  touch();
};
const current = () => session.get().layouts.find((l) => l.id === session.get().active);

/** While a layout is being put on screen, changes do not come from the user. */
let applying: ReturnType<typeof setTimeout> | undefined;

export function applyLayout(source: "working" | "saved" = "working") {
  const dock = getDock();
  const layout = current();
  if (!dock || !layout) return;
  const json = (source === "working" ? layout.working : undefined) ?? layout.saved;
  const build = () => {
    dock.clear();
    templates[layout.template ?? "analyse"].build(dock);
  };
  clearTimeout(applying);
  // Dockview reports its changes on later frames.
  applying = setTimeout(() => {
    applying = undefined;
    // Windows that were opened meanwhile, for example from the start page, do count.
    if (getDock() === dock) countBoards();
    if (getDock() === dock && !json?.popoutGroups?.length && !sameOutline(outline(dock.toJSON()), applied)) layoutChanged();
  }, 300);
  view.set({ blocked: [] });
  try {
    if (json) {
      dock.clear();
      dock.fromJSON(json);
      void findBlocked(dock, json);
    } else build();
  } catch {
    // A layout from another version that no longer loads falls back to the template.
    build();
  }
  const applied = outline(dock.toJSON());
  activateShown();
  countBoards();
  // An untouched template is its own saved state.
  if (!json) change(layout.id, { base: applied, edited: false });
}

/** Browsers open windows only after a click, so detached ones may be missing after a reload. */
async function findBlocked(dock: DockviewApi, json: SerializedDockview) {
  const wanted = json.popoutGroups ?? [];
  if (!wanted.length) return;
  await dock.popoutRestorationPromise;
  const blocked = wanted.flatMap(({ data, position }) => {
    const panel = data?.views[0];
    const found = panel && dock.getPanel(panel);
    return found && found.api.location.type !== "popout" ? [{ panel, position: position ?? undefined }] : [];
  });
  if (getDock() === dock) view.set({ blocked });
}

export function openLayout(id: string) {
  if (!session.get().layouts.some((l) => l.id === id)) return;
  const changed = session.get().active !== id;
  session.set({ active: id });
  view.set({ page: "workspace" });
  if (changed) applyLayout();
  touch();
}

/** The windows are being arranged by the program, not by the user. */
export const isApplying = () => applying !== undefined;

/** Goes to a layout with room for a game, if the current one shows no board for it. */
export function analysisLayout() {
  const { layouts } = session.get();
  const layout = layouts.find((l) => l.template === "analyse") ?? layouts.find((l) => l.template === "prepare");
  if (layout) openLayout(layout.id);
}

export function setFiles(change: Partial<Files>) {
  session.set((s) => ({ files: { ...s.files, ...change } }));
  touch();
}

/** Called by the docking area whenever windows moved or changed. */
export function layoutChanged() {
  const dock = getDock();
  const layout = current();
  if (!dock || !layout || applying || leaving) return;
  const working = dock.toJSON();
  change(layout.id, { working, edited: !layout.base || !sameOutline(outline(working), layout.base) });
}

export function saveLayout() {
  const dock = getDock();
  if (!dock) return;
  const saved = dock.toJSON();
  change(session.get().active, { saved, base: outline(saved), working: undefined, edited: false });
}
/** Back to the arrangement that comes with the program. */
export function originalLayout() {
  change(session.get().active, { saved: undefined, working: undefined, edited: false });
  applyLayout();
}
export const missingTemplates = (layouts: Layout[]) => (Object.keys(templates) as TemplateId[]).filter((id) => !layouts.some((l) => l.template === id));
export function addTemplate(template: TemplateId) {
  const id = session.get().layouts.some((l) => l.id === template) ? crypto.randomUUID() : template;
  session.set((s) => ({ layouts: [...s.layouts, { id, template }] }));
  openLayout(id);
}
export function resetLayout() {
  change(session.get().active, { working: undefined, edited: false });
  applyLayout("saved");
}
export function addLayout(name: string) {
  const dock = getDock();
  if (!dock) return;
  const id = crypto.randomUUID();
  const saved = dock.toJSON();
  session.set((s) => ({
    // The old layout keeps its last saved state; the changes move to the new one.
    layouts: [...s.layouts.map((l) => (l.id === s.active ? { ...l, working: undefined, edited: false } : l)), { id, name, saved, base: outline(saved) }],
    active: id,
  }));
  touch();
}
export const renameLayout = (id: string, name: string) => change(id, { name });
export function deleteLayout(id: string) {
  const { layouts, active } = session.get();
  const rest = layouts.filter((l) => l.id !== id);
  const next = rest[0];
  if (!next) return;
  session.set({ layouts: rest });
  if (active === id) openLayout(next.id);
  touch();
}
