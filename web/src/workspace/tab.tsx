import { type IDockviewHeaderActionsProps, type IDockviewPanelHeaderProps } from "dockview-react";
import { AppWindow, Copy, Ellipsis, Maximize2, Minimize2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useEngines, useSources } from "@/lib/data";
import { header } from "@/lib/game";
import { type Key, useI18n } from "@/lib/i18n";
import { notify, useBoard } from "@/lib/state";
import type { PanelParams } from "@/panels/types";
import { cn } from "@/lib/cn";
import { Chip } from "@/ui/chip";
import { Menu, MenuItem } from "@/ui/menu";
import { getDock } from "./dock";

const surname = (name: string) => name.split(",")[0] ?? name;

function useTitle(params: PanelParams): string {
  const { t } = useI18n();
  const engines = useEngines().data;
  const board = useBoard(params.board ?? 0);
  if (params.kind === "engine") return engines?.find((e) => e.id === params.engine)?.name ?? t("workspace.kind.engine");
  if (params.kind === "board") {
    const [white, black] = [header(board.tree, "White"), header(board.tree, "Black")];
    if (white || black) return `${surname(white) || "?"} – ${surname(black) || "?"}`;
  }
  return t(`workspace.kind.${params.kind}` as Key);
}

function SourceChip({ source }: { source: string }) {
  const known = useSources().data?.some((s) => s.id === source);
  return known || source === "masters" ? <Chip kind={source} /> : null;
}

export function Tab({ api, params }: IDockviewPanelHeaderProps) {
  const p = params as PanelParams;
  const { t } = useI18n();
  const engines = useEngines().data;
  const title = useTitle(p);
  const [active, setActive] = useState(api.isActive || api.isVisible);
  useEffect(() => {
    const visible = api.onDidVisibilityChange((e) => setActive(e.isVisible));
    return () => visible.dispose();
  }, [api]);
  useEffect(() => api.setTitle(title), [api, title]);
  return (
    <div
      className={cn("group flex h-full cursor-pointer items-center gap-1.5 pr-1.5 pl-2.5", active && "font-semibold")}
      onMouseDown={(e) => {
        if (e.button === 1) api.close();
      }}
    >
      {p.board !== undefined && (
        <span className="grid size-[18px] place-items-center rounded-[5px] bg-tag text-[11px] font-bold text-tag-foreground">
          <span className="sr-only">{t("common.board", { number: "" })}</span>
          {p.board}
        </span>
      )}
      {p.kind === "engine" && <Chip kind={engines?.find((e) => e.id === p.engine)?.family ?? ""} />}
      {p.kind === "explorer" && p.source && <SourceChip source={p.source} />}
      <span className="max-w-48 truncate">{title}</span>
      <button
        type="button"
        aria-label={t("workspace.closeWindow")}
        className="grid size-4.5 cursor-pointer place-items-center rounded opacity-0 outline-none group-hover:opacity-70 hover:bg-border hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          api.close();
        }}
      >
        <X className="size-3" />
      </button>
    </div>
  );
}

const action = "grid size-6 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none hover:bg-border hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-3.5";

/** Buttons at the right end of every group of windows. */
export function GroupActions({ api, activePanel }: IDockviewHeaderActionsProps) {
  const { t } = useI18n();
  const [maximized, setMaximized] = useState(false);
  const [place, setPlace] = useState(api.location.type);
  useEffect(() => {
    const moved = api.onDidLocationChange((e) => setPlace(e.location.type));
    return () => moved.dispose();
  }, [api]);
  if (!activePanel) return null;
  const detach = async () => {
    const opened = await getDock()?.addPopoutGroup(activePanel, { popoutUrl: "/popout.html" });
    if (opened === false) notify(t("workspace.popupBlocked"), true);
  };
  const size = () => {
    if (activePanel.api.isMaximized()) activePanel.api.exitMaximized();
    else activePanel.api.maximize();
    setMaximized(activePanel.api.isMaximized());
  };
  return (
    <div className="flex h-full items-center gap-0.5 px-1.5">
      {place !== "popout" && (
        <button type="button" className={action} aria-label={t("workspace.detach")} title={t("workspace.detach")} onClick={() => void detach()}>
          <AppWindow />
        </button>
      )}
      {place === "grid" && (
        <Menu
          trigger={
            <button type="button" className={action} aria-label={t("workspace.more")}>
              <Ellipsis />
            </button>
          }
        >
          <MenuItem onClick={size}>
            {maximized ? <Minimize2 /> : <Maximize2 />}
            {t(maximized ? "workspace.restore" : "workspace.maximize")}
          </MenuItem>
          <MenuItem onClick={() => getDock()?.addFloatingGroup(activePanel)}>
            <Copy />
            {t("workspace.float")}
          </MenuItem>
          <MenuItem onClick={() => activePanel.api.close()}>
            <X />
            {t("workspace.closeWindow")}
          </MenuItem>
        </Menu>
      )}
    </div>
  );
}
