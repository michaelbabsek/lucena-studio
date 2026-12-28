import { beforeEach, expect, it, vi } from "vitest";
import { boards, openDialog, state } from "@/lib/state";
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
});

it("gives every key combination one meaning", () => {
  const combos = Object.values(shortcuts).flatMap((s) => ("also" in s ? [s.combo, s.also] : [s.combo]));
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

it("opens the search for players with a letter, but not while typing or in a menu", () => {
  const input = document.body.appendChild(document.createElement("input"));
  const menu = document.body.appendChild(document.createElement("div"));
  menu.setAttribute("role", "menu");
  press("p", {}, input);
  press("p", {}, menu);
  press("p", { ctrlKey: true });
  expect(overlay.get().open).toBeNull();
  press("p");
  expect(overlay.get()).toMatchObject({ open: "palette", players: true });
  showOverlay("palette");
  expect(overlay.get().players).toBe(false);
  input.remove();
  menu.remove();
});

it("moves on the active board, but not behind a dialog", () => {
  const step = vi.spyOn(boards, "step");
  press("ArrowRight");
  expect(step).toHaveBeenCalledWith(state.get().active, "next");
  openDialog({ type: "account" });
  press("ArrowRight");
  expect(step).toHaveBeenCalledTimes(1);
});

it("goes to the start and the end of the game with the arrows, unless a list or menu uses them", () => {
  const step = vi.spyOn(boards, "step").mockClear();
  press("ArrowUp");
  expect(step).toHaveBeenLastCalledWith(state.get().active, "first");
  press("ArrowDown");
  expect(step).toHaveBeenLastCalledWith(state.get().active, "last");
  const menu = document.body.appendChild(document.createElement("div"));
  menu.addEventListener("keydown", (e) => e.preventDefault(), { once: true });
  press("ArrowDown", {}, menu);
  expect(step).toHaveBeenCalledTimes(2);
  menu.remove();
});

it("shows the same keys that it listens to", () => {
  expect(hintOf("palette")).toMatch(/K$/);
});
