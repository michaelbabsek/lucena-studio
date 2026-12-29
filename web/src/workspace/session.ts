// Layouts, boards and preferences, kept in the storage for the next start.
import type { DockviewApi, SerializedDockview } from "dockview-react";
import { api } from "@/lib/api";
import { replaced, references } from "@/lib/backend";
import { beyond } from "@/lib/book";
import { books, loadBooks } from "@/lib/books";
import * as game from "@/lib/game";
import { type Key, currentLanguage, languages, setLanguage, text } from "@/lib/i18n";
import { type Board, type Origin, notify, refresh, state } from "@/lib/state";
import { createStore } from "@/lib/store";
import { modernise } from "@/lib/strength";
import type { PanelParams } from "@/panels/types";
import { activateShown, countBoards, getDock, isPlayBoard, shownBoards, view } from "./dock";
import { firstBoards } from "./first-boards";
import { type Outline, outline, sameOutline } from "./outline";
import { withoutKind } from "./remove-kind";
import { type TemplateId, buildTemplate, templates } from "./templates";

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

export type Theme = "system" | "light" | "dark" | "lucena";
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
  /** False while the storage does not answer. Changes then wait in this window. */
  online: boolean;
}
interface SavedBoard {
  pgn: string;
  path: number[];
  flipped: boolean;
  stored?: number;
  origin?: Origin;
  book?: number;
  dirty: boolean;
}
/** Raised when the layouts that come with the program or the meaning of what is stored have changed. */
const VERSION = 8;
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

const boardsIn = (json: SerializedDockview | undefined) => Object.values(json?.panels ?? {}).flatMap((p) => (p.params as PanelParams | undefined)?.board ?? []);

/** The boards that the layouts out of sight show, so that a new board does not share its game with one of them. */
export function boardsElsewhere(): number[] {
  const { layouts, active } = session.get();
  return layouts.flatMap((l) => (l.id === active ? [] : [...boardsIn(l.working), ...boardsIn(l.saved)]));
}

/** Layouts that no longer come with the program. Whoever kept one has its name stored, in the language of that day. */
const FORMER: Record<string, Key> = { three: "workspace.three", prepare: "workspace.prepare" };

export const layoutName = (layout: Layout, t: (key: Key) => string = text) => {
  const former = FORMER[layout.id];
  if (former && Object.values(languages).some((texts) => texts[former] === layout.name)) return t(former);
  return layout.name ?? (layout.template ? t(templates[layout.template].name) : layout.id);
};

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
  const pack = (b: Board): SavedBoard => {
    // A repertoire can be large and is stored already: only own moves and the way to the position are kept.
    const { book } = books.get();
    const { tree, path } = b.book !== undefined && b.book === book?.id ? beyond(b.tree, b.path, book.tree) : b;
    return { pgn: game.toPgn(tree), path: [...path], flipped: b.flipped, stored: b.stored, origin: b.origin, book: b.book, dirty: b.dirty };
  };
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
    if (!pending) forget();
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

/** Where a closing page leaves what it could not save any more: the worker with the storage ends together with it. */
const LEFT = "workspace";
function leave() {
  leaving = true;
  // Closing can still be cancelled in a dialog of the browser.
  setTimeout(() => (leaving = false), 1000);
  if (!pending || replaced()) return;
  try {
    localStorage.setItem(LEFT, JSON.stringify(snapshot()));
  } catch {
    // Only the changes of the last moment are lost.
  }
}
function forget() {
  try {
    localStorage.removeItem(LEFT);
  } catch {
    // It was never written.
  }
}
function left(): Saved | null {
  try {
    return JSON.parse(localStorage.getItem(LEFT) ?? "null") as Saved | null;
  } catch {
    return null;
  }
}

/** Only the languages the app has; the first start follows the browser. */
const browserLanguage = () => navigator.languages.map((l) => l.split("-")[0] ?? "").find((l) => l in languages) ?? "en";

export async function load() {
  let saved: Saved | null;
  try {
    saved = await api.setting<Saved>("workspace");
    saved = left() ?? saved;
  } catch {
    // Starting without the saved workspace would overwrite it later, so wait for the storage instead.
    session.set({ online: false });
    setTimeout(load, 1500);
    return;
  }
  if (saved) {
    const boards: Record<number, Board> = {};
    for (const [id, b] of Object.entries(saved.boards)) {
      const tree = game.parseGame(b.pgn);
      boards[Number(id)] = { tree, path: game.nodeAt(tree, b.path) ? b.path : [], flipped: b.flipped, stored: b.stored, origin: b.origin, book: b.book, dirty: b.dirty };
    }
    if (Object.keys(boards).length) state.set({ boards, active: saved.activeBoard });
    // They get the rest of their repertoire back.
    if (Object.values(boards).some((b) => b.book !== undefined)) void loadBooks();
    setLanguage(saved.language);
    const version = saved.version ?? 1;
    // Supplied layouts that were never saved by the user were rebuilt for version 2.
    const renew = (l: Layout): Layout => {
      if (version < 2 && l.template && !l.saved) return { id: l.id, name: l.name, template: l.template };
      return modernise(l);
    };
    // Version 4 no longer has "Three boards", version 6 no "Openings". They stay as the user's own layout if they saved it,
    // or if unsaved moves are on the board that no other supplied layout shows.
    const removed: Record<string, { board: number; name: Key }> = { three: { board: 3, name: "workspace.three" }, prepare: { board: 2, name: "workspace.prepare" } };
    const keep = (l: Layout): Layout[] => {
      const old = removed[l.template ?? ""];
      if (!old) return [renew(l)];
      if (!l.saved && !(l.working && saved?.boards[old.board]?.dirty)) return [];
      const { template: _, ...own } = l;
      return [{ ...renew(own), name: l.name ?? text(old.name) }];
    };
    // Versions 5 and 6 arrange the analysis anew. A board with unsaved moves that only the old arrangement shows keeps it.
    const rearrange = (l: Layout): Layout => {
      if (version >= 6 || l.template !== "analyse" || l.saved) return l;
      return hides(l) ? l : { id: l.id, name: l.name, template: l.template };
    };
    const hides = (l: Layout) => boardsIn(l.working).some((n) => n !== templates[l.template ?? "analyse"].board && saved?.boards[n]?.dirty);
    // Version 8 arranges all supplied layouts anew, for those who have not changed them.
    const refit = (l: Layout): Layout => (version >= 8 || !l.template || l.saved || l.edited || hides(l) ? l : { id: l.id, name: l.name, template: l.template });
    // Version 6 no longer has the window "Repertoire gaps".
    const clean = (l: Layout): Layout => {
      if (version >= 6) return l;
      const [own, working] = [l.saved, l.working].map((json) => json && withoutKind(json, "repertoire"));
      if (own === l.saved && working === l.working) return l;
      const shown = l.edited ? own : (working ?? own);
      return { ...l, saved: own, working, base: shown ? outline(shown) : l.base };
    };
    const kept = saved.layouts.flatMap(keep).map(rearrange).map(clean).map(refit);
    // It also has a layout for openings again. Whoever kept the old one does not get a second.
    const at = version < 8 && !kept.some((l) => l.id === "prepare") ? kept.findIndex((l) => l.template === "analyse") : -1;
    if (at >= 0) kept.splice(at + 1, 0, { id: "openings", template: "openings" });
    const layouts = kept.length ? kept : initial();
    const analysis = version < 5 ? layouts.find((l) => l.template === "analyse") : undefined;
    const active = (analysis ?? layouts.find((l) => l.id === saved?.active) ?? layouts.find((l) => l.template === "analyse") ?? layouts[0])?.id;
    // Until version 6 "dark" was the look that is now called "lucena".
    const theme = version < 7 && saved.theme === "dark" ? "lucena" : (saved.theme ?? session.get().theme);
    session.set((s) => ({ layouts, active: active ?? s.active, theme, recent: saved?.recent ?? [], files: saved?.files ?? s.files }));
  } else {
    setLanguage(browserLanguage());
    state.set({ boards: await firstBoards() });
  }
  applyTheme(session.get().theme);
  session.set({ loaded: true, online: true });
  state.subscribe(watchBoards());
  if (left()) touch();
  let missing = references.loading().length;
  references.subscribe(() => {
    const now = references.loading().length;
    if (now < missing) refresh();
    missing = now;
  });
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

const THEME = "theme";
/** The colours of the last visit, until the storage has answered: otherwise every start begins in the wrong ones. */
export function earlyTheme() {
  try {
    const theme = localStorage.getItem(THEME);
    if (theme) document.documentElement.dataset.theme = theme;
  } catch {
    // Without this storage the right colours come a moment later.
  }
}

export function applyTheme(theme: Theme) {
  try {
    if (theme === "system") localStorage.removeItem(THEME);
    else localStorage.setItem(THEME, theme);
  } catch {
    // See above.
  }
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

/** `keep` are the boards for a supplied arrangement, the most important one first. */
export function applyLayout(source: "working" | "saved" = "working", keep: readonly number[] = []) {
  const dock = getDock();
  const layout = current();
  if (!dock || !layout) return;
  const json = (source === "working" ? layout.working : undefined) ?? layout.saved;
  const build = () => {
    dock.clear();
    buildTemplate(dock, layout.template ?? "analyse", keep);
  };
  clearTimeout(applying);
  // Dockview reports its changes on later frames.
  applying = setTimeout(() => {
    applying = undefined;
    // Windows that were opened meanwhile do count.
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
  activateShown();
  const applied = outline(dock.toJSON());
  countBoards();
  // An untouched template is its own saved state. With other boards than its own it has to be remembered.
  if (!json) change(layout.id, { base: applied, edited: false, ...(keep.length > 0 && { working: dock.toJSON() }) });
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
  // A supplied layout that comes up for the first time shows the board one was looking at, except for a game to play.
  const { active } = state.get();
  const here = shownBoards().includes(active) && !isPlayBoard(active) ? [active] : [];
  session.set({ active: id });
  if (changed) applyLayout("working", current()?.template === "practise" ? [] : here);
  touch();
}

/** The windows are being arranged by the program, not by the user. */
export const isApplying = () => applying !== undefined;

/** Goes to a supplied layout, also after the user has deleted it. */
function suppliedLayout(template: TemplateId) {
  const layout = session.get().layouts.find((l) => l.template === template);
  if (layout) openLayout(layout.id);
  else addTemplate(template);
}
export const analysisLayout = () => suppliedLayout("analyse");
export const playLayout = () => suppliedLayout("practise");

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
/** The boards of this layout, the current one first. */
function boardsHere(): number[] {
  const { active } = state.get();
  const shown = shownBoards();
  return shown.includes(active) ? [active, ...shown.filter((n) => n !== active)] : shown;
}
/** Back to the arrangement that comes with the program. */
export function originalLayout() {
  const keep = boardsHere();
  change(session.get().active, { saved: undefined, working: undefined, edited: false });
  applyLayout("working", keep);
}
export const missingTemplates = (layouts: Layout[]) => (Object.keys(templates) as TemplateId[]).filter((id) => !layouts.some((l) => l.template === id));
export function addTemplate(template: TemplateId) {
  const id = session.get().layouts.some((l) => l.id === template) ? crypto.randomUUID() : template;
  session.set((s) => ({ layouts: [...s.layouts, { id, template }] }));
  openLayout(id);
}
export function resetLayout() {
  const keep = boardsHere();
  change(session.get().active, { working: undefined, edited: false });
  applyLayout("saved", keep);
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
