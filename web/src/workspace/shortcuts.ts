// All keys of the frame in one table: the key handler, the hints in menus and the overview read the same entries.
import { editBoard } from "@/lib/actions";
import type { Key } from "@/lib/i18n";
import { boards, openDialog, state } from "@/lib/state";
import { createStore } from "@/lib/store";
import { focusGroup, focusTab } from "./dock";
import { openLayout, session, setFiles } from "./session";

const mac = /Mac/.test(navigator.userAgent);

/** Which of the frame's own overlays is open. */
export const overlay = createStore<{ open: "palette" | "shortcuts" | null; /** The palette finds players only. */ players: boolean; query: string }>({ open: null, players: false, query: "" });
export const showOverlay = (open: "palette" | "shortcuts" | null) => overlay.set({ open, players: false, query: "" });
/** The search for players, with a name if one is known already. */
export const showPlayers = (query = "") => overlay.set({ open: "palette", players: true, query });

export interface Shortcut {
  /** "mod" is ⌘ on the Mac and Ctrl elsewhere, "1…9" any digit. */
  combo: string;
  /** A second key for the same. */
  also?: string;
  label: Key;
  group: "general" | "game" | "windows";
  /** "always" also works while typing and with open dialogs, "typing" only the former, "page" neither. */
  scope: "always" | "typing" | "page";
  run: (e: KeyboardEvent) => void;
}

const step = (to: Parameters<typeof boards.step>[1]) => () => boards.step(state.get().active, to);

export const shortcuts = {
  palette: { combo: "mod+k", label: "palette.title", group: "general", scope: "always", run: () => showOverlay(overlay.get().open === "palette" ? null : "palette") },
  // A single letter like "f" for the board: with Ctrl or ⌘ and Shift browsers print or open private windows.
  players: { combo: "p", label: "playerLookup.find", group: "general", scope: "page", run: () => showPlayers() },
  help: { combo: "?", label: "palette.shortcuts", group: "general", scope: "page", run: () => showOverlay("shortcuts") },
  save: { combo: "mod+s", label: "palette.saveGame", group: "general", scope: "typing", run: () => openDialog({ type: "save", board: state.get().active }) },
  edit: { combo: "e", label: "palette.editGame", group: "game", scope: "page", run: editBoard },
  previous: { combo: "ArrowLeft", label: "palette.previous", group: "game", scope: "page", run: step("previous") },
  next: { combo: "ArrowRight", label: "palette.next", group: "game", scope: "page", run: step("next") },
  first: { combo: "Home", also: "ArrowUp", label: "palette.first", group: "game", scope: "page", run: step("first") },
  last: { combo: "End", also: "ArrowDown", label: "palette.last", group: "game", scope: "page", run: step("last") },
  flip: { combo: "f", label: "palette.flip", group: "game", scope: "page", run: () => boards.flip(state.get().active) },
  layout: {
    combo: "alt+1…9",
    label: "palette.switchLayout",
    group: "windows",
    // While typing, ⌥5 is the way to "[" on a German keyboard.
    scope: "page",
    run: (e) => {
      const layout = session.get().layouts[Number(e.code.slice(5)) - 1];
      if (layout) openLayout(layout.id);
    },
  },
  files: { combo: "mod+b", label: "palette.files", group: "windows", scope: "typing", run: () => setFiles({ open: !session.get().files.open }) },
  nextGroup: { combo: "F6", label: "palette.nextGroup", group: "windows", scope: "page", run: () => focusGroup(1) },
  previousGroup: { combo: "shift+F6", label: "palette.previousGroup", group: "windows", scope: "page", run: () => focusGroup(-1) },
  nextTab: { combo: "alt+PageDown", label: "palette.nextTab", group: "windows", scope: "page", run: () => focusTab(1) },
  previousTab: { combo: "alt+PageUp", label: "palette.previousTab", group: "windows", scope: "page", run: () => focusTab(-1) },
} satisfies Record<string, Shortcut>;

const NAMES: Record<string, string> = {
  mod: mac ? "⌘" : "Ctrl",
  alt: mac ? "⌥" : "Alt",
  shift: mac ? "⇧" : "Shift",
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
  PageUp: mac ? "⇞" : "PgUp",
  PageDown: mac ? "⇟" : "PgDn",
  Home: mac ? "↖" : "Home",
  End: mac ? "↘" : "End",
};
export const keysOf = (combo: string) => combo.split("+").map((k) => NAMES[k] ?? (k.length === 1 ? k.toUpperCase() : k));
/** As shown in menus: ⌘K or Ctrl+K. */
export const hintOf = (name: keyof typeof shortcuts) => keysOf(shortcuts[name].combo).join(mac ? "" : "+");
export const layoutHint = (number: number) => NAMES.alt + (mac ? "" : "+") + number;

export function matches(combo: string, e: KeyboardEvent): boolean {
  const parts = combo.split("+");
  const key = parts.pop() ?? "";
  if (parts.includes("mod") !== (e.metaKey || e.ctrlKey) || parts.includes("alt") !== e.altKey) return false;
  // The physical key: ⌥1 types "¡" on some keyboards.
  if (key === "1…9") return /^Digit[1-9]$/.test(e.code) && !e.shiftKey;
  // Whether "?" needs Shift depends on the keyboard.
  if (key === "?") return e.key === "?";
  return parts.includes("shift") === e.shiftKey && e.key === key;
}

// Elements in a detached window belong to its own realm, so `instanceof HTMLElement` would be wrong there.
const typing = (target: EventTarget | null) => {
  const element = target as Partial<HTMLElement> | null;
  // An open menu jumps to the entry with the typed letter.
  return !!element?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element?.tagName ?? "") || !!element?.closest?.("[role=menu]");
};

/** Handles a key press in the main window or in a detached one. Windows with own keys stop the event. */
export function onKey(e: KeyboardEvent) {
  const all: Shortcut[] = Object.values(shortcuts);
  const found = all.find((s) => matches(s.combo, e) || (s.also && matches(s.also, e)));
  if (!found) return;
  const covered = !!state.get().dialog || !!overlay.get().open;
  // The browser must not offer to save the page instead.
  if (found.scope === "typing" && covered) return e.preventDefault();
  if (found.scope === "page" && (typing(e.target) || covered)) return;
  // Menus and lists use the arrow keys themselves.
  if (found.scope === "page" && e.defaultPrevented) return;
  e.preventDefault();
  if ((found.group === "general" || found.combo.startsWith("alt+1")) && e.view !== window) window.focus();
  found.run(e);
}
