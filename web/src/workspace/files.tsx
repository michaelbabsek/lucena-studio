// The file explorer: at the left of the windows in every layout, unfolded from the bar beside it (rail.tsx).
import { type PointerEvent, useCallback, useRef } from "react";
import { useI18n } from "@/lib/i18n";
import LibraryPanel from "@/panels/library";
import type { PanelParams } from "@/panels/types";
import { session, setFiles } from "./session";

const [MIN, MAX] = [220, 560];
const STEP = 20;

export function Files() {
  const { t } = useI18n();
  const { width, options } = session.use((s) => s.files);
  const frame = useRef<HTMLElement>(null);
  const update = useCallback((change: Partial<PanelParams>) => setFiles({ options: change.options }), []);
  const resize = (to: number) => setFiles({ width: Math.round(Math.min(MAX, Math.max(MIN, to))) });
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const left = frame.current?.getBoundingClientRect().left ?? 0;
    e.currentTarget.setPointerCapture(e.pointerId);
    const handle = e.currentTarget;
    const move = (event: globalThis.PointerEvent) => resize(event.clientX - left);
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("lostpointercapture", end);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", end);
  };
  return (
    <aside ref={frame} aria-label={t("workspace.kind.library")} className="relative shrink-0" style={{ width }}>
      <div className="h-full overflow-hidden rounded-r-xl">
        <LibraryPanel id="files" params={{ kind: "library", options }} update={update} />
      </div>
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={t("workspace.filesWidth")}
        aria-valuenow={width}
        aria-valuemin={MIN}
        aria-valuemax={MAX}
        className="absolute inset-y-0 -right-2 w-2 cursor-col-resize touch-none rounded outline-none hover:bg-drop/40 focus-visible:bg-drop/70 active:bg-drop/70"
        onPointerDown={drag}
        onKeyDown={(e) => {
          const by = { ArrowLeft: -STEP, ArrowRight: STEP }[e.key];
          if (!by) return;
          e.stopPropagation();
          resize(width + by);
        }}
      />
    </aside>
  );
}
