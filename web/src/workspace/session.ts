// Layouts, boards and preferences, kept on the server so that every browser shows the same workspace.
import type { SerializedDockview } from "dockview-react";
import { api } from "@/lib/api";
import * as game from "@/lib/game";
import { currentLanguage, setLanguage, text } from "@/lib/i18n";
import { type Board, notify, state } from "@/lib/state";
import { createStore } from "@/lib/store";
import { getDock, view } from "./dock";
import { type TemplateId, templates } from "./templates";

export interface Layout {
  id: string;
  /** Own name; template layouts use the translated template name until renamed. */
  name?: string;
  template?: TemplateId;
  /** The state "Discard changes" goes back to. */
  saved?: SerializedDockview;
  working?: SerializedDockview;
}

export type Theme = "system" | "light" | "dark";
interface Session {
  layouts: Layout[];
  active: string;
  theme: Theme;
  loaded: boolean;
}
interface SavedBoard {
  pgn: string;
  path: number[];
  flipped: boolean;
  stored?: number;
  dirty: boolean;
}
interface Saved {
  layouts: Layout[];
  active: string;
  theme: Theme;
  language: string;
  boards: Record<number, SavedBoard>;
  activeBoard: number;
}

const initial = (): Layout[] => (Object.keys(templates) as TemplateId[]).map((id) => ({ id, template: id }));
export const session = createStore<Session>({ layouts: initial(), active: "analyse", theme: "system", loaded: false });

export const layoutName = (layout: Layout, t = text) =>
  layout.name ?? (layout.template ? t(templates[layout.template].name) : layout.id);

let timer: ReturnType<typeof setTimeout> | undefined;
let complained = false;
/** Saves soon; several changes in a row become one request. */
export function touch() {
  if (!session.get().loaded) return;
  clearTimeout(timer);
  timer = setTimeout(save, 600);
}

async function save() {
  const { layouts, active, theme } = session.get();
  const { boards, active: activeBoard } = state.get();
  const pack = (b: Board): SavedBoard => ({ pgn: game.toPgn(b.tree), path: [...b.path], flipped: b.flipped, stored: b.stored, dirty: b.dirty });
  const value: Saved = {
    layouts,
    active,
    theme,
    language: currentLanguage(),
    activeBoard,
    boards: Object.fromEntries(Object.entries(boards).map(([id, b]) => [id, pack(b)])),
  };
  try {
    await api.saveSetting("workspace", value);
    complained = false;
  } catch {
    if (!complained) notify(text("workspace.offline"), true);
    complained = true;
  }
}

export async function load() {
  let saved: Saved | null = null;
  try {
    saved = await api.setting<Saved>("workspace");
  } catch {
    notify(text("workspace.offline"), true);
  }
  if (saved) {
    const boards: Record<number, Board> = {};
    for (const [id, b] of Object.entries(saved.boards)) {
      const tree = game.parseGame(b.pgn);
      boards[Number(id)] = { tree, path: game.nodeAt(tree, b.path) ? b.path : [], flipped: b.flipped, stored: b.stored, dirty: b.dirty };
    }
    if (Object.keys(boards).length) state.set({ boards, active: saved.activeBoard });
    setLanguage(saved.language);
    // Layouts added by a newer version appear at the end.
    const known = new Set(saved.layouts.map((l) => l.id));
    const layouts = saved.layouts.length ? saved.layouts : initial();
    session.set({ layouts: known.size ? layouts : initial(), active: saved.active, theme: saved.theme });
  }
  applyTheme(session.get().theme);
  session.set({ loaded: true });
  state.subscribe(watchBoards());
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

const change = (id: string, update: Partial<Layout>) => {
  session.set((s) => ({ layouts: s.layouts.map((l) => (l.id === id ? { ...l, ...update } : l)) }));
  touch();
};
const current = () => session.get().layouts.find((l) => l.id === session.get().active);

/** True while a layout is being put on screen, so that this does not count as a change by the user. */
let applying = false;

export function applyLayout(source: "working" | "saved" = "working") {
  const dock = getDock();
  const layout = current();
  if (!dock || !layout) return;
  applying = true;
  try {
    const json = (source === "working" ? layout.working : undefined) ?? layout.saved;
    dock.clear();
    if (json) dock.fromJSON(json);
    else if (layout.template) templates[layout.template].build(dock);
  } catch {
    // A layout from another version that no longer loads falls back to the template.
    dock.clear();
    templates[layout.template ?? "analyse"].build(dock);
  }
  // Dockview reports its changes on later frames.
  setTimeout(() => {
    applying = false;
  }, 300);
}

export function openLayout(id: string) {
  if (!session.get().layouts.some((l) => l.id === id)) return;
  const changed = session.get().active !== id;
  session.set({ active: id });
  view.set({ page: "workspace" });
  if (changed) applyLayout();
  touch();
}

/** Called by the docking area whenever windows moved or changed. */
export function layoutChanged() {
  const dock = getDock();
  if (dock && !applying) change(session.get().active, { working: dock.toJSON() });
}

export function saveLayout() {
  const dock = getDock();
  if (dock) change(session.get().active, { saved: dock.toJSON(), working: undefined });
}
export function resetLayout() {
  change(session.get().active, { working: undefined });
  applyLayout("saved");
}
export function addLayout(name: string) {
  const dock = getDock();
  if (!dock) return;
  const id = crypto.randomUUID();
  session.set((s) => ({
    // The old layout keeps its last saved state; the changes move to the new one.
    layouts: [...s.layouts.map((l) => (l.id === s.active ? { ...l, working: undefined } : l)), { id, name, saved: dock.toJSON() }],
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
