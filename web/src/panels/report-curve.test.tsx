import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { EvaluationCurve, stretches } from "./report-curve";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let close = () => {};
afterEach(() => act(() => close()));
function show(node: ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  close = () => root.unmount();
  act(() => root.render(node));
  return host.firstElementChild as HTMLElement;
}

it("draws gaps as gaps", () => {
  expect(stretches([50, 60, null, 40, null, 30, 20, 10])).toEqual([
    { from: 0, values: [50, 60] },
    { from: 5, values: [30, 20, 10] },
  ]);
});

it("moves through the game with the keyboard", () => {
  const onSelect = vi.fn();
  const curve = show(<EvaluationCurve points={[50, 52, 48, 70]} current={2} onSelect={onSelect} />);
  expect(curve.getAttribute("aria-valuetext")).toContain("48 %");
  for (const key of ["ArrowRight", "ArrowLeft", "Home", "End", "PageDown", "a"]) act(() => void curve.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
  expect(onSelect.mock.calls.flat()).toEqual([3, 1, 0, 3, 3]);
});

it("is a picture when nothing can be selected", () => {
  const curve = show(<EvaluationCurve points={[50, 52]} />);
  expect(curve.getAttribute("role")).toBe("img");
  expect(curve.tabIndex).toBe(-1);
});
