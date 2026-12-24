import { useEffect, useState } from "react";
import { DialogHost } from "@/dialogs/host";
import Home from "@/home/home";
import { useI18n } from "@/lib/i18n";
import { openDialog, state } from "@/lib/state";
import { cn } from "@/lib/cn";
import { Lockup } from "@/brand/logo";
import { Bar } from "@/workspace/bar";
import { view } from "@/workspace/dock";
import { Palette } from "@/workspace/palette";
import { session } from "@/workspace/session";
import { onKey } from "@/workspace/shortcuts";
import { Shortcuts } from "@/workspace/shortcuts-dialog";
import { Tour } from "@/workspace/tour";
import { Files } from "@/workspace/files";
import { Workspace } from "@/workspace/workspace";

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

/** Before the saved workspace is there. A quick start shows only the table, a slow one says what is going on. */
function Waiting() {
  const { t } = useI18n();
  const online = session.use((s) => s.online);
  return (
    <div className="grid h-full animate-in place-content-center justify-items-center gap-5 p-6 text-center text-bar-foreground delay-300 duration-200 fade-in fill-mode-both">
      <Lockup />
      <p role="status" className="max-w-[44ch] text-balance">
        {online ? t("common.loading") : t("workspace.unreachable")}
      </p>
      {!online && <p className="max-w-[44ch] text-balance text-bar-foreground/75">{t("workspace.unreachableHint")}</p>}
    </div>
  );
}

export function App() {
  const { t } = useI18n();
  const loaded = session.use((s) => s.loaded);
  const page = view.use((s) => s.page);
  const files = session.use((s) => s.files.open);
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
  if (!loaded) return <Waiting />;
  return (
    <div className="flex h-full flex-col">
      <Bar />
      <main className="relative min-h-0 flex-1">
        {(opened || page === "workspace") && (
          <div inert={page !== "workspace"} className={cn("absolute inset-0 flex gap-2 px-2 pb-2 transition-[opacity,visibility] duration-200", page !== "workspace" && "invisible opacity-0")}>
            {files && <Files />}
            <div className="min-w-0 flex-1">
              <Workspace />
            </div>
          </div>
        )}
        {page === "home" && (
          <div className="absolute inset-0 animate-in overflow-auto duration-200 fade-in">
            <Home />
          </div>
        )}
      </main>
      <DialogHost />
      <Palette />
      <Shortcuts />
      <Tour />
      <Notice />
      {over && <div className="pointer-events-none fixed inset-3 z-[1200] grid place-content-center rounded-xl border-2 border-dashed border-tag bg-background/80 font-display text-2xl font-extrabold text-bar-foreground">{t("workspace.dropFiles")}</div>}
    </div>
  );
}

/** The first picture already has the right fonts; a slow disk does not hold it up for long. */
export function fonts() {
  const wanted = ["13px Inter", "800 20px 'Inter Tight'", "700 11px 'JetBrains Mono'"].map((font) => document.fonts.load(font));
  return Promise.race([Promise.allSettled(wanted), new Promise((done) => setTimeout(done, 800))]);
}
