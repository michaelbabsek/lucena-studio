import { type IDockviewHeaderActionsProps, type IDockviewPanel, type IDockviewPanelHeaderProps } from "dockview-react";
import { AppWindow, Copy, Ellipsis, ListTree, Maximize2, Minimize2, PanelBottomDashed, PanelLeftDashed, PanelRightDashed, PanelTopDashed, PanelsTopLeft, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useEngines, useSources } from "@/lib/data";
import { header } from "@/lib/game";
import { type Key, useI18n } from "@/lib/i18n";
import { useBoard } from "@/lib/state";
import { people } from "@/lib/people";
import { nameWith } from "@/lib/strength";
import { playerOf, whoOf } from "@/panels/player-logic";
import type { PanelParams } from "@/panels/types";
import { cn } from "@/lib/cn";
import { Chip } from "@/ui/chip";
import { Menu, MenuButtons, MenuGroup, MenuItem } from "@/ui/menu";
import { detach, dockAtEdge, float, getDock, useBoardNumber, view } from "./dock";

const surname = (name: string) => name.split(",")[0] ?? name;

function useTitle(params: PanelParams): string {
  const { t } = useI18n();
  const engines = useEngines().data;
  const board = useBoard(params.board ?? 0);
  const known = people.use((s) => s.list);
  if (params.kind === "engine") {
    const engine = engines?.find((e) => e.id === params.engine);
    return engine ? nameWith(engine, params.elo) : t("workspace.kind.engine");
  }
  if (params.kind === "board") {
    const [white, black] = [header(board.tree, "White"), header(board.tree, "Black")];
    if (white || black) return `${surname(white) || "?"} – ${surname(black) || "?"}`;
  }
  // The table has the bare name, the moves say what they are.
  const player = playerOf(params, known)?.name;
  if (player) return params.kind === "players" ? t("player.movesOf", { name: player }) : player;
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
  const numbered = view.use((s) => s.numbered);
  const number = useBoardNumber(p.board ?? 0);
  const [active, setActive] = useState(api.isActive || api.isVisible);
  useEffect(() => {
    const visible = api.onDidVisibilityChange((e) => setActive(e.isVisible));
    return () => visible.dispose();
  }, [api]);
  useEffect(() => api.setTitle(title), [api, title]);
  return (
    <div
      title={title}
      data-tour="tab"
      className={cn("group relative flex h-full min-w-0 cursor-pointer items-center gap-1.5 px-2.5", active && "font-semibold @min-[300px]:pr-6")}
      onMouseDown={(e) => {
        if (e.button === 1) api.close();
      }}
    >
      {numbered && p.board !== undefined && (
        <span className="grid size-[18px] shrink-0 place-items-center rounded-[5px] bg-tag text-[11px] font-bold text-tag-foreground">
          <span className="sr-only">{t("common.board", { number: "" })}</span>
          {number}
        </span>
      )}
      {p.kind === "engine" && <Chip kind={engines?.find((e) => e.id === p.engine)?.family ?? ""} />}
      {p.kind === "explorer" && p.source && <SourceChip source={p.source} />}
      {p.kind === "players" && whoOf(p) && <ListTree aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />}
      <span className="max-w-48 truncate">{title}</span>
      {active && (
        <button
          type="button"
          aria-label={t("workspace.closeWindow")}
          className="absolute inset-y-1.5 right-1 grid w-4.5 cursor-pointer place-items-center rounded bg-card text-muted-foreground opacity-0 outline-none group-hover:opacity-100 hover:bg-border hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            api.close();
          }}
        >
          <X className="size-3" />
        </button>
      )}
    </div>
  );
}

const action = "grid size-6 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none hover:bg-border hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-3.5";

const edges = [
  ["left", "workspace.dropEdge.left", PanelLeftDashed],
  ["right", "workspace.dropEdge.right", PanelRightDashed],
  ["above", "workspace.dropEdge.top", PanelTopDashed],
  ["below", "workspace.dropEdge.bottom", PanelBottomDashed],
] as const;

/** Tabs that have become too narrow to read are listed in the menu by name. */
function TabList({ panels, active }: { panels: IDockviewPanel[]; active: IDockviewPanel }) {
  const { t } = useI18n();
  return (
    <MenuGroup label={t("workspace.tabs")}>
      {panels.map((p) => (
        <MenuItem key={p.id} hint={p === active ? "✓" : undefined} onClick={() => p.api.setActive()}>
          {p.title}
        </MenuItem>
      ))}
    </MenuGroup>
  );
}

/** Below this width the tabs need the space; the button moves into the menu. */
const NARROW = 300;

/** Buttons at the right end of every group of windows. */
export function GroupActions({ api, activePanel, group, panels }: IDockviewHeaderActionsProps) {
  const { t } = useI18n();
  const [maximized, setMaximized] = useState(() => api.isMaximized());
  const [place, setPlace] = useState(api.location.type);
  const [narrow, setNarrow] = useState(api.width < NARROW);
  useEffect(() => {
    const listeners = [
      api.onDidLocationChange((e) => setPlace(e.location.type)),
      api.onDidDimensionsChange((e) => setNarrow(e.width < NARROW)),
      getDock()?.onDidMaximizedGroupChange(() => setMaximized(api.isMaximized())),
    ];
    return () => listeners.forEach((l) => l?.dispose());
  }, [api]);
  if (!activePanel) return null;
  if (place === "popout") {
    const back = () => getDock()?.getPopouts().find((p) => p.group === group)?.window.close();
    return (
      <div className="flex h-full items-center px-1.5">
        <button type="button" className={action} aria-label={t("workspace.attach")} title={t("workspace.attach")} onClick={back}>
          <PanelsTopLeft />
        </button>
      </div>
    );
  }
  return (
    <div className="flex h-full items-center gap-0.5 px-1.5">
      {!narrow && (
        <button type="button" className={action} aria-label={t("workspace.detach")} title={t("workspace.detach")} onClick={() => void detach(activePanel)}>
          <AppWindow />
        </button>
      )}
      <Menu
        trigger={
          <button type="button" className={action} aria-label={t("workspace.more")} title={t("workspace.more")}>
            <Ellipsis />
          </button>
        }
      >
        {panels.length > 1 && <TabList panels={panels} active={activePanel} />}
        {place === "grid" && (
          <MenuItem onClick={() => (api.isMaximized() ? api.exitMaximized() : api.maximize())}>
            {maximized ? <Minimize2 /> : <Maximize2 />}
            {t(maximized ? "workspace.restore" : "workspace.maximize")}
          </MenuItem>
        )}
        <MenuItem onClick={() => void detach(activePanel)}>
          <AppWindow />
          {t("workspace.detach")}
        </MenuItem>
        {place === "grid" && (
          <MenuItem onClick={() => float(activePanel)}>
            <Copy />
            {t("workspace.float")}
          </MenuItem>
        )}
        <MenuButtons
          label={t("workspace.dock")}
          buttons={edges.map(([position, label, Icon]) => ({ label: t(label), icon: <Icon />, run: () => dockAtEdge(activePanel, position) }))}
        />
        <MenuItem onClick={() => activePanel.api.close()}>
          <X />
          {t("workspace.closeWindow")}
        </MenuItem>
      </Menu>
    </div>
  );
}
