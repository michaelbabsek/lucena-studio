import { ChevronDown, CloudOff, PictureInPicture2, Plus, Search, UserRoundSearch } from "lucide-react";
import { type DragEvent, type KeyboardEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Lockup } from "@/brand/logo";
import { AccountButton } from "@/cloud/button";
import { references } from "@/lib/backend";
import { copyFen, copyPgn, newGame, editBoard } from "@/lib/actions";
import type { EngineInfo } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useEngines } from "@/lib/data";
import { type Key, languages, useI18n } from "@/lib/i18n";
import { openDialog, state } from "@/lib/state";
import { addable } from "@/panels/registry";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Dialog } from "@/ui/dialog";
import { Field, Input } from "@/ui/field";
import { Menu, MenuGroup, MenuItem } from "@/ui/menu";
import { addEngine, backUp, exportMine, exportRepertoires, themes } from "./commands";
import { addWindow, detach, reopenDetached, view } from "./dock";
import { type Layout, addLayout, addTemplate, analysisLayout, changeLanguage, deleteLayout, layoutName, missingTemplates, openLayout, originalLayout, renameLayout, resetLayout, saveLayout, session, setTheme } from "./session";
import { hintOf, layoutHint, showOverlay, showPlayers } from "./shortcuts";
import { templates } from "./templates";
import { startTour } from "./tour-state";

function NameDialog({ title, initial, onSave, onClose }: { title: string; initial: string; onSave: (name: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(initial);
  const save = () => {
    if (!name.trim()) return;
    onSave(name.trim());
    onClose();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter") return;
    // Otherwise the same key press opens the menu again, which gets the focus back.
    e.preventDefault();
    save();
  };
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="default" disabled={!name.trim()} onClick={save}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <Field label={t("workspace.layoutName")}>
        <Input autoFocus value={name} maxLength={40} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} onKeyDown={onKeyDown} />
      </Field>
    </Dialog>
  );
}

function DeleteDialog({ layout, onClose }: { layout: Layout; onClose: () => void }) {
  const { t } = useI18n();
  const remove = () => {
    deleteLayout(layout.id);
    onClose();
  };
  return (
    <Dialog
      title={t("workspace.deleteQuestion", { name: layoutName(layout, t) })}
      description={t("workspace.deleteEffect")}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="destructive" onClick={remove}>
            {t("common.delete")}
          </Button>
        </>
      }
    />
  );
}

/** Tells whether the content of a row fits, without a list of breakpoints for every language. */
function useFits() {
  const space = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    if (!space.current || !content.current) return;
    const measure = () => setFits((content.current?.offsetWidth ?? 0) <= (space.current?.clientWidth ?? 0));
    const observer = new ResizeObserver(measure);
    observer.observe(space.current);
    observer.observe(content.current);
    measure();
    return () => observer.disconnect();
  }, []);
  return { space, content, fits };
}

type Asking = { kind: "new" } | { kind: "rename" | "delete"; layout: Layout };
const box = "flex items-center gap-0.5 rounded-lg border border-bar-foreground/25 bg-bar-foreground/10 p-0.5";

function Layouts() {
  const { t } = useI18n();
  const layouts = session.use((s) => s.layouts);
  const active = session.use((s) => s.active);
  const [asking, setAsking] = useState<Asking | null>(null);
  const { space, content, fits } = useFits();
  const layout = layouts.find((l) => l.id === active);
  const close = () => setAsking(null);
  const actions = (
    <>
      <MenuItem onClick={() => setAsking({ kind: "new" })}>{t("workspace.newLayout")}</MenuItem>
      <MenuItem disabled={!layout?.edited} onClick={saveLayout}>
        {t("workspace.saveLayout")}
      </MenuItem>
      <MenuItem disabled={!layout?.edited} onClick={resetLayout}>
        {t("workspace.resetLayout")}
      </MenuItem>
      <MenuItem disabled={!layout} onClick={() => layout && setAsking({ kind: "rename", layout })}>
        {t("workspace.renameLayout")}
      </MenuItem>
      <MenuItem disabled={!layout || layouts.length < 2} onClick={() => layout && setAsking({ kind: "delete", layout })}>
        {t("workspace.deleteLayout")}
      </MenuItem>
      {layout?.template && (layout.saved || layout.edited) && <MenuItem onClick={originalLayout}>{t("workspace.originalLayout")}</MenuItem>}
      {missingTemplates(layouts).map((id) => (
        <MenuItem key={id} onClick={() => addTemplate(id)}>
          {t("workspace.bringBack", { name: t(templates[id].name) })}
        </MenuItem>
      ))}
    </>
  );
  return (
    <nav ref={space} data-tour="layouts" aria-label={t("workspace.layouts")} className="relative flex h-8 min-w-0 flex-1 items-center">
      <div ref={content} inert={!fits} className={cn(box, "absolute left-0", !fits && "invisible")}>
        {layouts.map((l, i) => {
          const current = l.id === active;
          return (
            <button
              key={l.id}
              type="button"
              aria-current={current ? "page" : undefined}
              onClick={() => openLayout(l.id)}
              onDoubleClick={() => setAsking({ kind: "rename", layout: l })}
              className={cn(
                "flex h-6.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5 font-medium whitespace-nowrap text-bar-foreground outline-none transition-colors hover:bg-bar-foreground/15 focus-visible:ring-2 focus-visible:ring-bar-foreground",
                current && "bg-bar-active text-bar-active-foreground hover:bg-bar-active",
              )}
            >
              <span className="max-w-44 truncate">{layoutName(l, t)}</span>
              {i < 9 && <span className="text-[11px] opacity-70 max-xl:hidden">{layoutHint(i + 1)}</span>}
            </button>
          );
        })}
        <Menu
          trigger={
            <Button variant="plainBar" size="icon" className="size-6.5" aria-label={t("workspace.layoutActions")} title={t("workspace.layoutActions")}>
              <Plus />
            </Button>
          }
        >
          {actions}
        </Menu>
      </div>
      {!fits && (
        <div className={cn(box, "min-w-0")}>
          <Menu
            trigger={
              <button
                type="button"
                className="flex h-6.5 min-w-0 cursor-pointer items-center gap-1.5 rounded-md bg-bar-active px-2.5 font-medium text-bar-active-foreground outline-none focus-visible:ring-2 focus-visible:ring-bar-foreground [&_svg]:size-3.5"
              >
                <span className="truncate">{layout ? layoutName(layout, t) : t("workspace.layouts")}</span>
                <ChevronDown className="shrink-0" />
              </button>
            }
          >
            <MenuGroup label={t("workspace.layouts")}>
              {layouts.map((l, i) => (
                <MenuItem key={l.id} hint={i < 9 ? layoutHint(i + 1) : undefined} onClick={() => openLayout(l.id)}>
                  <span className={cn(l.id === active && "font-semibold")}>{layoutName(l, t)}</span>
                </MenuItem>
              ))}
            </MenuGroup>
            <MenuGroup label={t("workspace.thisLayout")}>{actions}</MenuGroup>
          </Menu>
        </div>
      )}
      {asking?.kind === "new" && <NameDialog title={t("workspace.newLayout")} initial={t("workspace.untitled", { number: layouts.length + 1 })} onClose={close} onSave={addLayout} />}
      {asking?.kind === "rename" && <NameDialog title={t("workspace.renameLayout")} initial={layoutName(asking.layout, t)} onClose={close} onSave={(name) => renameLayout(asking.layout.id, name)} />}
      {asking?.kind === "delete" && <DeleteDialog layout={asking.layout} onClose={close} />}
    </nav>
  );
}

const menu = (label: string) => (
  <Button variant="plainBar" className="px-2">
    {label}
  </Button>
);

/** While a window is dragged, the right end of the bar becomes the way into its own browser window. */
function DetachTarget() {
  const { t } = useI18n();
  const [over, setOver] = useState(false);
  const drop = (e: DragEvent) => {
    e.preventDefault();
    const { dragging } = view.get();
    view.set({ dragging: null });
    if (dragging) void detach(dragging);
  };
  return (
    <div className="flex shrink-0 animate-in items-center gap-3 duration-150 fade-in">
      <span className="text-bar-foreground/75 max-lg:hidden">{t("workspace.dragCancel")}</span>
      <div
        onDragEnter={(e) => (e.preventDefault(), setOver(true))}
        onDragOver={(e) => e.preventDefault()}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={cn("flex h-8 items-center gap-2 rounded-lg border border-dashed border-drop px-3 font-semibold transition-colors [&_*]:pointer-events-none [&_svg]:size-3.5", over && "bg-drop/30")}
      >
        <PictureInPicture2 />
        {t("workspace.dropDetach")}
      </div>
    </div>
  );
}

/** Network and strength are chosen in the window; here every kind of engine appears once. */
function perFamily(engines: EngineInfo[]) {
  return [...new Set(engines.map((e) => e.family))].flatMap((family) => {
    const all = engines.filter((e) => e.family === family);
    const engine = all[0];
    return engine ? [{ engine, name: all.length > 1 ? engine.name.replace(/(\s\d+M?)+$/, "") : engine.name }] : [];
  });
}

function AddWindow() {
  const { t } = useI18n();
  const engines = useEngines().data ?? [];
  return (
    <Menu
      trigger={
        <Button data-tour="add" variant="bar">
          {t("workspace.add")}
          <ChevronDown />
        </Button>
      }
    >
      <MenuGroup label={t("workspace.windows")}>
        {addable.map((kind) => (
          <MenuItem key={kind} onClick={() => addWindow(kind)}>
            {t(`workspace.kind.${kind}` as Key)}
          </MenuItem>
        ))}
      </MenuGroup>
      <MenuGroup label={t("workspace.engines")}>
        {perFamily(engines).map(({ engine, name }) => (
          <MenuItem key={engine.id} onClick={() => addEngine(engine)}>
            <Chip kind={engine.family} />
            {name}
          </MenuItem>
        ))}
      </MenuGroup>
    </Menu>
  );
}

function Status() {
  const { t } = useI18n();
  const detached = view.use((s) => s.detached);
  const blocked = view.use((s) => s.blocked.length);
  const online = session.use((s) => s.online);
  const loading = useSyncExternalStore(references.subscribe, references.loading);
  return (
    <>
      {loading[0] && (
        <span role="status" className="text-bar-foreground/75 max-xl:sr-only">
          {t("workspace.loadingDatabase", { name: loading[0].name, percent: Math.floor(loading[0].share * 100) })}
        </span>
      )}
      {!online && (
        <span role="alert" title={t("workspace.offline")} className="flex items-center gap-1.5 rounded-md bg-bar-active px-2 py-1 font-medium text-bar-active-foreground [&_svg]:size-3.5">
          <CloudOff />
          <span className="max-lg:sr-only">{t("workspace.offlineShort")}</span>
        </span>
      )}
      {blocked > 0 && (
        <Button variant="bar" onClick={() => void reopenDetached()} title={t("workspace.reopen", { count: blocked })}>
          <PictureInPicture2 />
          <span className="max-xl:sr-only">{t("workspace.reopen", { count: blocked })}</span>
        </Button>
      )}
      {detached > 0 && <span className="text-bar-foreground/75 max-xl:hidden">{t("workspace.detached", { count: detached })}</span>}
    </>
  );
}

export function Bar() {
  const { t, language } = useI18n();
  const theme = session.use((s) => s.theme);
  const dragging = view.use((s) => !!s.dragging);
  const board = () => state.get().active;
  return (
    <header className="flex h-11 shrink-0 items-center gap-3 px-3 text-bar-foreground">
      <button
        type="button"
        aria-label={t("workspace.analysisBoard")}
        title={t("workspace.analysisBoard")}
        onClick={analysisLayout}
        className="cursor-pointer rounded-md px-1 py-1 outline-none focus-visible:ring-2 focus-visible:ring-bar-foreground"
      >
        <Lockup />
      </button>
      <div className="flex">
        <Menu trigger={menu(t("workspace.file"))}>
          <MenuItem onClick={() => openDialog({ type: "import" })}>{t("workspace.import")}</MenuItem>
          <MenuItem onClick={() => openDialog({ type: "account" })}>{t("workspace.account")}</MenuItem>
          <MenuItem onClick={() => openDialog({ type: "database" })}>{t("workspace.newDatabase")}</MenuItem>
          <MenuItem onClick={() => openDialog({ type: "book" })}>{t("workspace.newBook")}</MenuItem>
          <MenuItem onClick={() => void exportMine()}>{t("workspace.exportMine")}</MenuItem>
          <MenuItem onClick={() => void exportRepertoires()}>{t("workspace.exportBooks")}</MenuItem>
          <MenuItem onClick={() => void backUp()}>{t("workspace.backup")}</MenuItem>
          <MenuItem onClick={() => openDialog({ type: "restore" })}>{t("workspace.restoreBackup")}</MenuItem>
        </Menu>
        <Menu trigger={menu(t("workspace.game"))}>
          <MenuItem onClick={() => newGame()}>{t("workspace.newGame")}</MenuItem>
          <MenuItem onClick={() => openDialog({ type: "setup", board: board() })}>{t("workspace.setup")}</MenuItem>
          <MenuItem hint={hintOf("save")} onClick={() => openDialog({ type: "save", board: board() })}>
            {t("workspace.saveGame")}
          </MenuItem>
          <MenuItem hint={hintOf("edit")} onClick={editBoard}>
            {t("workspace.editGame")}
          </MenuItem>
          <MenuItem onClick={() => void copyPgn(board())}>{t("workspace.copyPgn")}</MenuItem>
          <MenuItem onClick={() => void copyFen(board())}>{t("workspace.copyFen")}</MenuItem>
        </Menu>
        <Menu trigger={menu(t("workspace.window"))}>
          <MenuGroup label={t("workspace.appearance")}>
            {themes.map(([id, label, Icon]) => (
              <MenuItem key={id} hint={theme === id ? "✓" : undefined} onClick={() => setTheme(id)}>
                <Icon />
                {t(label)}
              </MenuItem>
            ))}
          </MenuGroup>
          <MenuGroup label={t("workspace.languages")}>
            {Object.entries(languages).map(([code, texts]) => (
              <MenuItem key={code} hint={language === code ? "✓" : undefined} onClick={() => changeLanguage(code)}>
                {texts["common.language"]}
              </MenuItem>
            ))}
          </MenuGroup>
          <MenuGroup label={t("workspace.help")}>
            <MenuItem hint={hintOf("help")} onClick={() => showOverlay("shortcuts")}>
              {t("palette.shortcuts")}
            </MenuItem>
            <MenuItem onClick={startTour}>{t("palette.tour")}</MenuItem>
          </MenuGroup>
        </Menu>
      </div>
      <Layouts />
      {dragging ? (
        <DetachTarget />
      ) : (
        <div className="flex shrink-0 items-center gap-2">
          <Status />
          <Button data-tour="players" variant="bar" onClick={() => showPlayers()} aria-label={t("playerLookup.find")} title={`${t("playerLookup.find")} (${hintOf("players")})`}>
            <UserRoundSearch />
            <span className="max-lg:hidden">{t("playerLookup.players")}</span>
          </Button>
          <Button data-tour="search" variant="bar" onClick={() => showOverlay("palette")} aria-label={t("workspace.search")} title={t("workspace.search")}>
            <Search />
            <span className="text-[11px] opacity-75 max-md:hidden">{hintOf("palette")}</span>
          </Button>
          <AddWindow />
          <AccountButton />
        </div>
      )}
    </header>
  );
}
