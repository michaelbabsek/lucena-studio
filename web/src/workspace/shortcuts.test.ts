import { beforeEach, expect, it, vi } from "vitest";
import { boards, openDialog, state } from "@/lib/state";
import { view } from "./dock";
import { hintOf, matches, onKey, overlay, shortcuts, showOverlay } from "./shortcuts";

const press = (key: string, more: KeyboardEventInit = {}, target: HTMLElement = document.body) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more });
  const stop = (e: Event) => onKey(e as KeyboardEvent);
  target.addEventListener("keydown", stop, { once: true });
  target.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  showOverlay(null);
  openDialog(null);
  view.set({ page: "workspace" });
});

it("gives every key combination one meaning", () => {
  const combos = Object.values(shortcuts).map((s) => s.combo);
  expect(new Set(combos).size).toBe(combos.length);
});

it("matches modifiers exactly", () => {
  expect(matches("mod+k", new KeyboardEvent("keydown", { key: "k", metaKey: true }))).toBe(true);
  expect(matches("mod+k", new KeyboardEvent("keydown", { key: "k" }))).toBe(false);
  expect(matches("F6", new KeyboardEvent("keydown", { key: "F6", shiftKey: true }))).toBe(false);
  expect(matches("alt+1…9", new KeyboardEvent("keydown", { key: "¡", code: "Digit1", altKey: true }))).toBe(true);
  expect(matches("?", new KeyboardEvent("keydown", { key: "?", shiftKey: true }))).toBe(true);
});

it("opens the overview, but not while typing or behind a dialog", () => {
  const input = document.body.appendChild(document.createElement("input"));
  press("?", {}, input);
  expect(overlay.get().open).toBeNull();
  openDialog({ type: "account" });
  press("?");
  expect(overlay.get().open).toBeNull();
  openDialog(null);
  press("?");
  expect(overlay.get().open).toBe("shortcuts");
  input.remove();
});

it("opens the palette from everywhere", () => {
  const input = document.body.appendChild(document.createElement("input"));
  expect(press("k", { ctrlKey: true }, input).defaultPrevented).toBe(true);
  expect(overlay.get().open).toBe("palette");
  input.remove();
});

it("moves on the active board only among the windows", () => {
  const step = vi.spyOn(boards, "step");
  press("ArrowRight");
  expect(step).toHaveBeenCalledWith(state.get().active, "next");
  view.set({ page: "home" });
  press("ArrowRight");
  expect(step).toHaveBeenCalledTimes(1);
});

it("shows the same keys that it listens to", () => {
  expect(hintOf("palette")).toMatch(/K$/);
});
