// What the menus and the command palette offer, defined once.
import { AppWindow, BookDown, BookPlus, ClipboardPaste, CloudDownload, Copy, DatabaseZap, FilePlus2, FlipVertical2, HardDriveDownload, HardDriveUpload, Import, Keyboard, Languages, LayoutPanelLeft, type LucideIcon, Moon, Palette, PanelLeft, Pencil, Plus, Save, Sun, SunMoon, Undo2, UserRoundSearch, Waypoints } from "lucide-react";
import { copyFen, copyPgn, download, fail, newGame, editBoard } from "@/lib/actions";
import { type EngineInfo, api } from "@/lib/api";
import { exportBooks } from "@/lib/books";
import { type Key, currentLanguage, languages, text, translate } from "@/lib/i18n";
import { boardOf, boards, notify, openDialog, state } from "@/lib/state";
import { SEARCH } from "@/panels/engine-logic";
import { addable } from "@/panels/registry";
import { addWindow, openPanel } from "./dock";
import { type Theme, changeLanguage, layoutName, openLayout, resetLayout, saveLayout, session, setFiles, setTheme } from "./session";
import { hintOf, layoutHint, showOverlay, showPlayers } from "./shortcuts";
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
  ["lucena", "workspace.lucena", Palette],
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

export async function exportRepertoires() {
  try {
    const { count, archive } = await exportBooks();
    if (!count) return notify(text("workspace.noBooks"));
    download("repertoires.zip", archive);
    notify(text("workspace.exportedBooks", { count }));
  } catch (e) {
    fail(e);
  }
}

export async function backUp() {
  try {
    const day = new Date().toISOString().slice(0, 10);
    download(`lucena-${day}.sqlite`, await api.backup());
    // The games of other players are in a file of their own; `restore` knows it by the name.
    if ((await api.collections("online")).length) download(`online-${day}.sqlite`, await api.backup("online"));
    notify(text("workspace.backedUp"));
  } catch (e) {
    fail(e);
  }
}

export const addEngine = (e: EngineInfo) => openPanel("engine", { engine: e.id, running: true, ...(e.kind === "search" && { ...SEARCH, lines: 3 }) });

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
    action("players", "playerLookup.find", UserRoundSearch, () => showPlayers(), { hint: hintOf("players") }),
    action("newGame", "workspace.newGame", Plus, newGame),
    action("setup", "workspace.setup", ClipboardPaste, () => openDialog({ type: "setup", board: board() })),
    action("save", "workspace.saveGame", Save, () => openDialog({ type: "save", board: board() }), { hint: hintOf("save") }),
    action("edit", "workspace.editGame", Pencil, editBoard, { hint: hintOf("edit") }),
    action("copyPgn", "workspace.copyPgn", Copy, () => void copyPgn(board())),
    action("copyFen", "workspace.copyFen", Copy, () => void copyFen(board())),
    action("flip", "palette.flip", FlipVertical2, () => boards.flip(board()), { hint: hintOf("flip") }),
    action("import", "workspace.import", Import, () => openDialog({ type: "import" })),
    action("account", "workspace.account", CloudDownload, () => openDialog({ type: "account" })),
    action("files", "palette.files", PanelLeft, () => setFiles({ open: !session.get().files.open }), { hint: hintOf("files") }),
    action("database", "workspace.newDatabase", DatabaseZap, () => openDialog({ type: "database" })),
    action("book", "workspace.newBook", BookPlus, () => openDialog({ type: "book" })),
    action("export", "workspace.exportMine", FilePlus2, () => void exportMine()),
    action("exportBooks", "workspace.exportBooks", BookDown, () => void exportRepertoires()),
    action("backup", "workspace.backup", HardDriveDownload, () => void backUp()),
    action("restore", "workspace.restoreBackup", HardDriveUpload, () => openDialog({ type: "restore" })),
    ...(edited ? [action("saveLayout", "workspace.saveLayout", LayoutPanelLeft, saveLayout), action("resetLayout", "workspace.resetLayout", Undo2, resetLayout)] : []),
    ...themes.map(([id, key, icon]) => action(`theme:${id}`, key, icon, () => setTheme(id), { label: `${text("workspace.appearance")}: ${text(key)}`, extra: `${english(key) ?? ""} theme` })),
    ...Object.entries(languages).map(([code, texts]) => action(`language:${code}`, "workspace.languages", Languages, () => changeLanguage(code), { label: `${text("workspace.languages")}: ${texts["common.language"]}`, extra: "language" })),
    action("shortcuts", "palette.shortcuts", Keyboard, () => showOverlay("shortcuts"), { hint: hintOf("help") }),
    action("tour", "palette.tour", Waypoints, startTour),
  ];
}
