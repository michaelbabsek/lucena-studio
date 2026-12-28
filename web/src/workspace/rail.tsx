// The slim bar at the left edge: always there, unfolds the files beside it.
import { Database, Library, type LucideIcon, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { cn } from "@/lib/cn";
import { type Key, useI18n } from "@/lib/i18n";
import { type FilesView, useFilesView } from "./files-view";
import { session, setFiles } from "./session";
import { hintOf } from "./shortcuts";

const VIEWS: { id: FilesView; label: Key; hint: Key; icon: LucideIcon }[] = [
  { id: "own", label: "games.own", hint: "games.ownHint", icon: Database },
  { id: "public", label: "games.lookUp", hint: "games.lookUpHint", icon: Library },
];
const button = "relative grid h-10 w-full cursor-pointer place-items-center text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-[18px]";

export function Rail() {
  const { t } = useI18n();
  const open = session.use((s) => s.files.open);
  const { view, toggle } = useFilesView();
  const Fold = open ? PanelLeftClose : PanelLeftOpen;
  return (
    <nav aria-label={t("workspace.rail")} className={cn("flex w-10 shrink-0 flex-col bg-card py-1 text-card-foreground", open ? "rounded-l-xl border-r border-border" : "rounded-xl")}>
      {VIEWS.map(({ id, label, hint, icon: Icon }) => {
        const shown = open && view === id;
        return (
          <button key={id} type="button" aria-label={t(label)} aria-expanded={shown} title={`${t(label)}: ${t(hint)}`} className={cn(button, shown && "text-foreground")} onClick={() => toggle(id)}>
            {shown && <span aria-hidden="true" className="absolute inset-y-1.5 left-0 w-[3px] rounded-r bg-primary" />}
            <Icon />
          </button>
        );
      })}
      <button type="button" aria-label={t("palette.files")} aria-expanded={open} title={`${t("palette.files")} (${hintOf("files")})`} className={cn(button, "mt-auto")} onClick={() => setFiles({ open: !open })}>
        <Fold />
      </button>
    </nav>
  );
}
