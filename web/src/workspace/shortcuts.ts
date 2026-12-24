// All keys of the frame in one table: the key handler, the hints in menus and the overview read the same entries.
import type { Key } from "@/lib/i18n";
import { boards, openDialog, state } from "@/lib/state";
import { createStore } from "@/lib/store";
import { focusGroup, focusTab, view } from "./dock";
import { openLayout, session, setFiles } from "./session";

const mac = /Mac/.test(navigator.userAgent);

/** Which of the frame's own overlays is open. */
export const overlay = createStore<{ open: "palette" | "shortcuts" | null }>({ open: null });
export const showOverlay = (open: "palette" | "shortcuts" | null) => overlay.set({ open });

export interface Shortcut {
  /** "mod" is ⌘ on the Mac and Ctrl elsewhere, "1…9" any digit. */
  combo: string;
  label: Key;
  group: "general" | "game" | "windows";
  /** "always" also works while typing and with open dialogs, "typing" only the former, "workspace" only among the windows. */
  scope: "always" | "typing" | "page" | "workspace";
  run: (e: KeyboardEvent) => void;
}

const step = (to: Parameters<typeof boards.step>[1]) => () => boards.step(state.get().active, to);

export const shortcuts = {
  palette: { combo: "mod+k", label: "palette.title", group: "general", scope: "always", run: () => showOverlay(overlay.get().open === "palette" ? null : "palette") },
  help: { combo: "?", label: "palette.shortcuts", group: "general", scope: "page", run: () => showOverlay("shortcuts") },
  save: { combo: "mod+s", label: "palette.saveGame", group: "general", scope: "typing", run: () => openDialog({ type: "save", board: state.get().active }) },
  previous: { combo: "ArrowLeft", label: "palette.previous", group: "game", scope: "workspace", run: step("previous") },
  next: { combo: "ArrowRight", label: "palette.next", group: "game", scope: "workspace", run: step("next") },
  first: { combo: "Home", label: "palette.first", group: "game", scope: "workspace", run: step("first") },
  last: { combo: "End", label: "palette.last", group: "game", scope: "workspace", run: step("last") },
  flip: { combo: "f", label: "palette.flip", group: "game", scope: "workspace", run: () => boards.flip(state.get().active) },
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
  nextGroup: { combo: "F6", label: "palette.nextGroup", group: "windows", scope: "workspace", run: () => focusGroup(1) },
  previousGroup: { combo: "shift+F6", label: "palette.previousGroup", group: "windows", scope: "workspace", run: () => focusGroup(-1) },
  nextTab: { combo: "alt+PageDown", label: "palette.nextTab", group: "windows", scope: "workspace", run: () => focusTab(1) },
  previousTab: { combo: "alt+PageUp", label: "palette.previousTab", group: "windows", scope: "workspace", run: () => focusTab(-1) },
} satisfies Record<string, Shortcut>;

const NAMES: Record<string, string> = {
  mod: mac ? "⌘" : "Ctrl",
  alt: mac ? "⌥" : "Alt",
  shift: mac ? "⇧" : "Shift",
  ArrowLeft: "←",
  ArrowRight: "→",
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
  return !!element?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(element?.tagName ?? "");
};

/** Handles a key press in the main window or in a detached one. Windows with own keys stop the event. */
export function onKey(e: KeyboardEvent) {
  const all: Shortcut[] = Object.values(shortcuts);
  const found = all.find((s) => matches(s.combo, e));
  if (!found) return;
  const covered = !!state.get().dialog || !!overlay.get().open;
  // The browser must not offer to save the page instead.
  if (found.scope === "typing" && covered) return e.preventDefault();
  if (found.scope !== "always" && found.scope !== "typing" && (typing(e.target) || covered)) return;
  if (found.scope === "workspace" && view.get().page !== "workspace") return;
  e.preventDefault();
  if ((found.group === "general" || found.combo.startsWith("alt+1")) && e.view !== window) window.focus();
  found.run(e);
}
