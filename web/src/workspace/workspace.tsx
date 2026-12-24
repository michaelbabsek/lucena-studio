import { type DockviewReadyEvent, DockviewReact, type IDockviewPanelProps } from "dockview-react";
import { Component, type ReactNode, useCallback, useEffect, useRef } from "react";
import { useI18n } from "@/lib/i18n";
import { boards } from "@/lib/state";
import { panels } from "@/panels/registry";
import { Message } from "@/panels/shared";
import type { PanelParams } from "@/panels/types";
import { getDock, setDock, view } from "./dock";
import { applyLayout, applyTheme, layoutChanged, session } from "./session";
import { GroupActions, Tab } from "./tab";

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
  const Content = panels[p.kind];
  if (!Content) return null;
  return (
    <div
      className="flex h-full flex-col bg-card"
      onPointerDownCapture={() => {
        if (p.board !== undefined) boards.activate(p.board);
      }}
    >
      <Guard message={t("workspace.crashed")} retry={t("common.retry")}>
        <Content id={api.id} params={p} update={update} />
      </Guard>
    </div>
  );
}

const theme = { name: "lucena", className: "dockview-theme-lucena", gap: 8, dndOverlayMounting: "absolute", dndPanelOverlay: "content" } as const;
const components = { panel: PanelHost };

function Empty() {
  const { t } = useI18n();
  return <p className="grid h-full place-content-center text-bar-foreground/80">{t("workspace.empty")}</p>;
}

export function Workspace() {
  const own = useRef<DockviewReadyEvent["api"]>(null);
  useEffect(() => {
    // StrictMode runs the cleanup once right after mounting.
    if (own.current) setDock(own.current);
    return () => setDock(null);
  }, []);
  const ready = ({ api }: DockviewReadyEvent) => {
    own.current = api;
    setDock(api);
    applyLayout();
    api.onDidLayoutChange(layoutChanged);
    const count = () => view.set({ detached: api.getPopouts().length });
    api.onDidAddPopoutGroup((popout) => {
      count();
      // The new document starts without our language and colour scheme.
      popout.window.document.documentElement.lang = document.documentElement.lang;
      popout.window.document.title = document.title;
      applyTheme(session.get().theme);
    });
    api.onDidRemovePopoutGroup(count);
  };
  return (
    <DockviewReact
      theme={theme}
      components={components}
      defaultTabComponent={Tab}
      rightHeaderActionsComponent={GroupActions}
      watermarkComponent={Empty}
      popoutUrl="/popout.html"
      scrollbars="native"
      onReady={ready}
    />
  );
}

export const isWorkspaceReady = () => getDock() !== null;
