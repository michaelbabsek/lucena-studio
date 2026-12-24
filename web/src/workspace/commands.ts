// What the menus and the command palette offer, defined once.
import { AppWindow, ClipboardPaste, CloudDownload, Copy, DatabaseZap, FilePlus2, FlipVertical2, House, Import, Keyboard, Languages, LayoutPanelLeft, type LucideIcon, Moon, PanelLeft, Plus, Save, Sun, SunMoon, Undo2, UserRound, Waypoints } from "lucide-react";
import { copyFen, copyPgn, download, fail, newGame } from "@/lib/actions";
import { type EngineInfo, api } from "@/lib/api";
import { type Key, currentLanguage, languages, text, translate } from "@/lib/i18n";
import { boardOf, boards, notify, openDialog, state } from "@/lib/state";
import { addable } from "@/panels/registry";
import { addWindow, openPanel, view } from "./dock";
import { type Theme, changeLanguage, layoutName, openLayout, resetLayout, saveLayout, session, setFiles, setTheme } from "./session";
import { hintOf, layoutHint, showOverlay } from "./shortcuts";
import { startTour } from "./tour-state";

export interface Command {
  id: string;
  group: "layouts" | "windows" | "actions";
  label: string;
  /** Further words that find the command. */
  extra?: string;
  hint?: string;
  icon?: LucideIcon;
  /** Engine windows show their coloured chip instead of an icon. */
  chip?: string;
  run: () => void;
}

export const themes: [Theme, Key, LucideIcon][] = [
  ["light", "workspace.light", Sun],
  ["dark", "workspace.dark", Moon],
  ["system", "workspace.system", SunMoon],
];

export async function exportMine() {
  try {
    download("my-games.pgn", await api.exportGames({ source: "mine", filter: {} }));
    notify(text("workspace.exportedMine"));
  } catch (e) {
    fail(e);
  }
}

export const addEngine = (e: EngineInfo) => openPanel("engine", { engine: e.id, running: true, ...(e.kind === "search" && { depth: 24, threads: 2, lines: 3 }) });

/** A game with unsaved changes stays where it is: the new one goes to another board. */
export const wantsNewBoard = () => boardOf(state.get().active).dirty;

export function commands(engines: EngineInfo[]): Command[] {
  const { layouts, active } = session.get();
  const board = () => state.get().active;
  const edited = !!layouts.find((l) => l.id === active)?.edited;
  // English words find everything in every language.
  const english = (key: Key) => (currentLanguage() === "en" ? undefined : translate("en", key));
  const action = (id: string, key: Key, icon: LucideIcon, run: () => void, more: Partial<Command> = {}): Command => ({ id, group: "actions", label: text(key).replace(/…$/, ""), extra: english(key), icon, run, ...more });
  return [
    ...layouts.map((l, i): Command => ({
      id: `layout:${l.id}`,
      group: "layouts",
      label: layoutName(l),
      extra: `${text("workspace.layouts")} ${layoutName(l, (key) => translate("en", key))}`,
      hint: i < 9 ? layoutHint(i + 1) : undefined,
      icon: LayoutPanelLeft,
      run: () => openLayout(l.id),
    })),
    ...addable.map((kind): Command => {
      const key = `workspace.kind.${kind}` as Key;
      return { id: `window:${kind}`, group: "windows", label: text(key), extra: `${text("workspace.window")} ${english(key) ?? ""}`, icon: AppWindow, run: () => addWindow(kind) };
    }),
    ...engines.map((e): Command => ({ id: `engine:${e.id}`, group: "windows", label: e.name, extra: `${text("workspace.kind.engine")} ${e.family}`, chip: e.family, run: () => addEngine(e) })),
    action("newGame", "workspace.newGame", Plus, newGame),
    action("setup", "workspace.setup", ClipboardPaste, () => openDialog({ type: "setup", board: board() })),
    action("save", "workspace.saveGame", Save, () => openDialog({ type: "save", board: board() }), { hint: hintOf("save") }),
    action("copyPgn", "workspace.copyPgn", Copy, () => void copyPgn(board())),
    action("copyFen", "workspace.copyFen", Copy, () => void copyFen(board())),
    action("flip", "palette.flip", FlipVertical2, () => boards.flip(board()), { hint: hintOf("flip") }),
    action("import", "workspace.import", Import, () => openDialog({ type: "import" })),
    action("account", "workspace.account", CloudDownload, () => openDialog({ type: "account" })),
    action("me", "workspace.me", UserRound, () => openDialog({ type: "me" })),
    action("files", "palette.files", PanelLeft, () => setFiles({ open: !session.get().files.open }), { hint: hintOf("files") }),
    action("database", "workspace.newDatabase", DatabaseZap, () => openDialog({ type: "database" })),
    action("export", "workspace.exportMine", FilePlus2, () => void exportMine()),
    ...(edited ? [action("saveLayout", "workspace.saveLayout", LayoutPanelLeft, saveLayout), action("resetLayout", "workspace.resetLayout", Undo2, resetLayout)] : []),
    ...themes.map(([id, key, icon]) => action(`theme:${id}`, key, icon, () => setTheme(id), { label: `${text("workspace.appearance")}: ${text(key)}`, extra: `${english(key) ?? ""} theme` })),
    ...Object.entries(languages).map(([code, texts]) => action(`language:${code}`, "workspace.languages", Languages, () => changeLanguage(code), { label: `${text("workspace.languages")}: ${texts["common.language"]}`, extra: "language" })),
    action("home", "workspace.home", House, () => view.set({ page: "home" })),
    action("shortcuts", "palette.shortcuts", Keyboard, () => showOverlay("shortcuts"), { hint: hintOf("help") }),
    action("tour", "palette.tour", Waypoints, startTour),
  ];
}
