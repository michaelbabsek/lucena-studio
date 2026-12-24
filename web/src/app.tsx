import { useEffect, useState } from "react";
import { DialogHost } from "@/dialogs/host";
import Home from "@/home/home";
import { useI18n } from "@/lib/i18n";
import { boards, openDialog, state } from "@/lib/state";
import { cn } from "@/lib/cn";
import { Bar } from "@/workspace/bar";
import { view } from "@/workspace/dock";
import { Palette, togglePalette } from "@/workspace/palette";
import { load, openLayout, session } from "@/workspace/session";
import { Workspace } from "@/workspace/workspace";

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/** Shortcuts for the active board. Windows with own keys stop the event. */
export function onKey(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
    if (e.key === "k") return e.preventDefault(), togglePalette();
    if (e.key === "s") return e.preventDefault(), openDialog({ type: "save", board: state.get().active });
    return;
  }
  // The physical key: ⌥1 types "¡" on some keyboards.
  const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
  if (e.altKey && digit) {
    const layout = session.get().layouts[Number(digit) - 1];
    if (layout) e.preventDefault(), openLayout(layout.id);
    return;
  }
  if (e.altKey || typing(e.target) || state.get().dialog || view.get().page !== "workspace") return;
  const board = state.get().active;
  const step = ({ ArrowLeft: "previous", ArrowRight: "next", Home: "first", End: "last" } as const)[e.key];
  if (step) return e.preventDefault(), boards.step(board, step);
  if (e.key === "f") boards.flip(board);
}

/** PGN files can be dropped anywhere. */
function useFileDrop() {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setOver(true);
    };
    const leave = (e: DragEvent) => !e.relatedTarget && setOver(false);
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setOver(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) openDialog({ type: "import", files });
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);
  return over;
}

function Notice() {
  const notice = state.use((s) => s.notice);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => state.set({ notice: null }), notice.error ? 9000 : 4000);
    return () => clearTimeout(timer);
  }, [notice]);
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-6 z-[1100] flex justify-center px-4">
      {notice && (
        <p className={cn("pointer-events-auto max-w-lg animate-in rounded-lg border border-border bg-card px-4 py-2.5 font-medium text-card-foreground shadow-2xl fade-in slide-in-from-bottom-2", notice.error && "border-destructive")}>
          {notice.text}
        </p>
      )}
    </div>
  );
}

export function App() {
  const { t } = useI18n();
  const loaded = session.use((s) => s.loaded);
  const page = view.use((s) => s.page);
  const over = useFileDrop();
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // The workspace keeps running behind the start page once it was opened.
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (page === "workspace") setOpened(true);
  }, [page]);
  if (!loaded) return null;
  return (
    <div className="flex h-full flex-col">
      <Bar />
      <main className="relative min-h-0 flex-1">
        {(opened || page === "workspace") && (
          <div className={cn("absolute inset-0 px-2 pb-2", page !== "workspace" && "invisible")}>
            <Workspace />
          </div>
        )}
        {page === "home" && (
          <div className="absolute inset-0 overflow-auto">
            <Home />
          </div>
        )}
      </main>
      <DialogHost />
      <Palette />
      <Notice />
      {over && <div className="pointer-events-none fixed inset-3 z-[1200] grid place-content-center rounded-xl border-2 border-dashed border-tag bg-background/80 font-display text-2xl font-extrabold text-bar-foreground">{t("workspace.dropFiles")}</div>}
    </div>
  );
}

export const start = load;
