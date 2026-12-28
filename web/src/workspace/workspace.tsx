import { type DockviewApi, type DockviewGroupPanel, type DockviewReadyEvent, DockviewReact, type DockviewWillShowOverlayLocationEvent, type IDockviewPanel, type IDockviewPanelProps } from "dockview-react";
import { Component, type ReactNode, useCallback, useEffect, useMemo, useRef } from "react";
import { type Key, text, useI18n } from "@/lib/i18n";
import { boards } from "@/lib/state";
import { usePlaying } from "@/panels/play-session";
import { panels } from "@/panels/registry";
import { Message } from "@/panels/shared";
import { LINKED, type PanelKind, type PanelParams } from "@/panels/types";
import { Button } from "@/ui/button";
import { addWindow, boardClosed, boardInFront, countBoards, openPanel, runWaiting, setDock, view } from "./dock";
import { applyLayout, applyTheme, isApplying, layoutChanged, session } from "./session";
import { onKey } from "./shortcuts";
import { GroupActions, Tab } from "./tab";

/** Windows in which engines judge the position on a board. */
const JUDGES: ReadonlySet<PanelKind> = new Set(["engine", "levels", "pitfalls", "report"]);

/** One broken window must not take the others down. */
class Guard extends Component<{ children: ReactNode; message: string; retry: string }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return <Message action={{ label: this.props.retry, run: () => this.setState({ failed: false }) }}>{this.props.message}</Message>;
  }
}

function PanelHost({ api, params }: IDockviewPanelProps) {
  const { t } = useI18n();
  const p = params as PanelParams;
  const latest = useRef(p);
  latest.current = p;
  const update = useCallback(
    (change: Partial<PanelParams>) => {
      latest.current = { ...latest.current, ...change };
      api.updateParameters(latest.current);
      layoutChanged();
    },
    [api],
  );
  // A window whose board was closed has nothing to show, and an engine must not go on calculating for it.
  const alone = view.use((s) => p.board !== undefined && p.kind !== "board" && p.kind !== "play" && LINKED.has(p.kind) && !s.shown.includes(p.board));
  // Whoever plays gets no help, and the engines leave the computer to the opponent.
  const playing = usePlaying(JUDGES.has(p.kind) ? (p.board ?? 1) : undefined);
  const Content = panels[p.kind];
  if (!Content) return null;
  return (
    <div
      data-window
      tabIndex={-1}
      className="flex h-full flex-col bg-card outline-none"
      onPointerDownCapture={() => {
        if (p.board !== undefined) boards.activate(p.board);
      }}
    >
      <Guard message={t("workspace.crashed")} retry={t("common.retry")}>
        {alone ? (
          <Message action={{ label: t("workspace.showBoard"), run: () => openPanel("board", { board: p.board }) }}>{t("workspace.boardClosed")}</Message>
        ) : playing ? (
          <Message action={{ label: t("workspace.toGame"), run: () => openPanel("play", { board: p.board ?? 1 }) }}>{t("workspace.noHelp")}</Message>
        ) : (
          <Content id={api.id} params={p} update={update} />
        )}
      </Guard>
    </div>
  );
}

const theme = { name: "lucena", className: "dockview-theme-lucena", gap: 8, dndOverlayMounting: "absolute", dndPanelOverlay: "content" } as const;
const components = { panel: PanelHost };

function Empty() {
  const { t } = useI18n();
  return (
    <div className="grid h-full place-content-center justify-items-center gap-4 text-bar-foreground">
      <p className="text-bar-foreground/80">{t("workspace.empty")}</p>
      <div className="flex gap-2">
        {(["board", "notation", "games"] as const).map((kind) => (
          <Button key={kind} variant="bar" onClick={() => addWindow(kind)}>
            {t(`workspace.kind.${kind}` as Key)}
          </Button>
        ))}
      </div>
    </div>
  );
}

function followDrag(item: IDockviewPanel | DockviewGroupPanel) {
  // On the next frame, because changing the page in "dragstart" makes Chrome cancel the drag.
  requestAnimationFrame(() => view.set({ dragging: item }));
  // A moved tab is a new element, so its "dragend" may never arrive; but pointers only move again after the drag.
  const ends = ["dragend", "pointermove", "pointerdown"];
  const end = () => {
    for (const type of ends) window.removeEventListener(type, end, true);
    view.set({ dragging: null });
  };
  setTimeout(() => ends.forEach((type) => window.addEventListener(type, end, true)), 50);
}

/** Says in the drop area what will happen. The text reaches the stylesheet as a custom property. */
function describeDrop(root: HTMLElement, e: DockviewWillShowOverlayLocationEvent) {
  const target = e.group?.activePanel?.title ?? "";
  // Between two tabs there is no room for a sentence.
  const label =
    e.kind === "tab" ? "" : e.kind === "header_space" || e.position === "center"
      ? text("workspace.dropTab", { target })
      : e.kind === "edge"
        ? text(`workspace.dropEdge.${e.position}` as Key)
        : text(`workspace.drop.${e.position}` as Key, { target });
  root.style.setProperty("--drop-label", JSON.stringify(label));
}

function watchPopouts(api: DockviewApi) {
  const count = () => view.set({ detached: api.getPopouts().length });
  api.onDidAddPopoutGroup((popout) => {
    count();
    const { window: child, group } = popout;
    // The new document starts without our language, colour scheme and keys.
    child.document.documentElement.lang = document.documentElement.lang;
    applyTheme(session.get().theme);
    child.addEventListener("keydown", onKey);
    const rename = () => {
      child.document.title = `${group.activePanel?.title ?? ""} – Lucena Studio`;
    };
    rename();
    for (const p of group.panels) p.api.onDidTitleChange(rename);
    group.api.onDidActivePanelChange(rename);
  });
  api.onDidRemovePopoutGroup(count);
}

export function Workspace() {
  const { t, language } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  const dock = useRef<DockviewApi | null>(null);
  useEffect(() => {
    // React's strict mode runs effects twice, but Dockview reports itself only once.
    setDock(dock.current);
    return () => setDock(null);
  }, []);
  // What screen readers hear when windows move.
  const messages = useMemo(() => {
    // A new window has no title yet, only its id, which begins with its kind.
    const named = (title: string) => (/^[a-z]+-[0-9a-f]{8}$/.test(title) ? t(`workspace.kind.${title.split("-")[0]}` as Key) : title);
    const say = (key: Key) => (title: string) => t(key, { title: named(title) });
    return {
      panelOpened: say("workspace.said.opened"),
      panelClosed: say("workspace.said.closed"),
      groupMaximized: say("workspace.said.maximized"),
      groupRestored: say("workspace.said.restored"),
      groupFloated: say("workspace.said.floated"),
      groupDocked: say("workspace.said.docked"),
      groupPoppedOut: say("workspace.said.detached"),
    };
  }, [language]);
  const ready = ({ api }: DockviewReadyEvent) => {
    dock.current = api;
    setDock(api);
    applyLayout();
    runWaiting();
    api.onDidLayoutChange(() => {
      countBoards();
      layoutChanged();
    });
    api.onDidActivePanelChange(({ panel }) => !isApplying() && boardInFront(panel));
    api.onDidRemovePanel((panel) => !isApplying() && boardClosed(panel));
    watchPopouts(api);
    api.onWillDragPanel((e) => followDrag(e.panel));
    api.onWillDragGroup((e) => followDrag(e.group));
    api.onWillShowOverlay((e) => root.current && describeDrop(root.current, e));
  };
  return (
    <div ref={root} className="h-full">
      <DockviewReact
        theme={theme}
        components={components}
        defaultTabComponent={Tab}
        rightHeaderActionsComponent={GroupActions}
        watermarkComponent={Empty}
        popoutUrl="/popout.html"
        scrollbars="native"
        disableTabsOverflowList
        floatingGroupDragHandle="tabbar"
        messages={messages}
        onReady={ready}
      />
    </div>
  );
}
