import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { type Key, useI18n } from "@/lib/i18n";
import { Button } from "@/ui/button";
import { view } from "./dock";
import { hintOf } from "./shortcuts";
import { endTour, offerTour, tour } from "./tour-state";

/** Every step points at a real element; steps whose element is missing are skipped. */
const steps: { target: string; title: Key; text: Key }[] = [
  { target: '[data-tour="files"]', title: "palette.tourFilesTitle", text: "palette.tourFiles" },
  { target: '[data-tour="tab"]', title: "palette.tourWindowsTitle", text: "palette.tourWindows" },
  { target: '[data-tour="layouts"]', title: "palette.tourLayoutsTitle", text: "palette.tourLayouts" },
  { target: '[data-tour="search"]', title: "palette.tourSearchTitle", text: "palette.tourSearch" },
  { target: '[data-tour="add"]', title: "palette.tourAddTitle", text: "palette.tourAdd" },
];
const WIDTH = 320;
const GAP = 12;
const HEIGHT = 220;

const visibleBox = (selector: string) => {
  for (const element of document.querySelectorAll(selector)) {
    // The layouts take all free space of the bar, so their visible part counts.
    const inner = [...element.children].find((c) => !c.hasAttribute("inert") && c.getBoundingClientRect().width > 0);
    const box = (element.tagName === "NAV" && inner ? inner : element).getBoundingClientRect();
    if (box.width > 0) return box;
  }
  return null;
};

function Hint({ step }: { step: number }) {
  const { t } = useI18n();
  const [box, setBox] = useState<DOMRect | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const current = steps[step];
  useLayoutEffect(() => {
    if (!current) return endTour();
    let missing = 0;
    const follow = () => {
      const found = visibleBox(current.target);
      if (found) return setBox((old) => (old && old.x === found.x && old.y === found.y && old.width === found.width ? old : found));
      if (++missing > 10) tour.set({ step: step + 1 });
    };
    follow();
    const timer = setInterval(follow, 200);
    window.addEventListener("resize", follow);
    return () => {
      clearInterval(timer);
      window.removeEventListener("resize", follow);
    };
  }, [step]);
  useEffect(() => card.current?.focus(), [step, !box]);
  if (!current || !box) return null;
  const last = step === steps.length - 1;
  // Beside a tall element there is room, below it is none.
  const beside = box.bottom + GAP + HEIGHT > window.innerHeight;
  const left = beside ? Math.min(box.right + GAP, window.innerWidth - WIDTH - GAP) : Math.min(Math.max(GAP, box.left + Math.min(box.width / 2, 60) - 40), window.innerWidth - WIDTH - GAP);
  const arrow = Math.min(Math.max(16, box.left + Math.min(box.width / 2, 200) - left), WIDTH - 24);
  return (
    <>
      <div aria-hidden="true" className="pointer-events-none fixed z-[950] rounded-lg ring-2 ring-active ring-offset-2 ring-offset-wine transition-all duration-200" style={{ left: box.left, top: box.top, width: box.width, height: box.height }} />
      <div
        ref={card}
        role="dialog"
        tabIndex={-1}
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") endTour();
        }}
        className="fixed z-[951] grid animate-in gap-2 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-2xl outline-none duration-200 fade-in"
        style={{ left, top: beside ? box.top + 56 : box.bottom + GAP, width: WIDTH }}
      >
        <span aria-hidden="true" className={cn("absolute size-3 rotate-45 border-l border-border bg-card", beside ? "top-6 -left-[7px] border-b" : "-top-[7px] border-t")} style={beside ? undefined : { left: arrow }} />
        <h2 id="tour-title" className="font-display text-lg leading-tight font-extrabold tracking-tight">
          {t(current.title)}
        </h2>
        <p id="tour-text" className="text-muted-foreground">
          {t(current.text, { search: hintOf("palette"), help: hintOf("help") })}
        </p>
        <div className="flex items-center gap-2 pt-1">
          <span className="mr-auto text-muted-foreground">{t("palette.tourStep", { step: step + 1, total: steps.length })}</span>
          {!last && (
            <Button variant="ghost" onClick={endTour}>
              {t("palette.tourSkip")}
            </Button>
          )}
          <Button variant="default" onClick={() => (last ? endTour() : tour.set({ step: step + 1 }))}>
            {t(last ? "palette.tourDone" : "palette.tourNext")}
          </Button>
        </div>
      </div>
    </>
  );
}

/** At most four hints about the frame. It starts by itself the first time the windows are shown. */
export function Tour() {
  const step = tour.use((s) => s.step);
  const page = view.use((s) => s.page);
  const offered = useRef(false);
  useEffect(() => {
    if (page !== "workspace") {
      if (tour.get().step !== null) tour.set({ step: null });
      return;
    }
    if (offered.current) return;
    const timer = setTimeout(() => {
      offered.current = true;
      void offerTour();
    }, 900);
    return () => clearTimeout(timer);
  }, [page]);
  return step === null || page !== "workspace" ? null : <Hint step={step} />;
}
