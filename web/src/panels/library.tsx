import { ChevronDown, ChevronRight, Download, Ellipsis, FolderPlus, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { type DragEvent, type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { download, fail } from "@/lib/actions";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useCollections, useRemote, useSources } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { notify, openDialog, refresh, state } from "@/lib/state";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Input } from "@/ui/field";
import { getDock, newId, openPanel } from "@/workspace/dock";
import { type SavedFilter, type Scope, deleteFilter, fileName, loadSaved, renameFilter, saved, setScope } from "./games-filters";
import { draggedGames, transfer } from "./games-transfer";
import { Jobs } from "./library-jobs";
import { type TreeNode, buildTree, search } from "./library-tree";
import { Message, Panel } from "./shared";
import type { PanelParams, PanelProps } from "./types";

/** Chooses what the game list shows and brings the list up; next to the library if there is none. */
function show(scope: Scope, library: string) {
  setScope(scope);
  const dock = getDock();
  if (!dock || dock.panels.some((p) => (p.params as PanelParams | undefined)?.kind === "games")) return openPanel("games");
  dock.addPanel({ id: newId("games"), component: "panel", params: { kind: "games" }, position: { referencePanel: library, direction: "right" } });
}

const same = (a: Scope, b: Scope) => a.source === b.source && JSON.stringify(Object.entries(a.filter).sort()) === JSON.stringify(Object.entries(b.filter).sort());

/** Arrow keys walk through everything that can be opened, across the sections. */
function walk(e: KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step || !(e.target instanceof Element) || !e.target.matches("[data-entry]")) return;
  const entries = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-entry]")];
  entries[entries.indexOf(e.target as HTMLElement) + step]?.focus();
  e.preventDefault();
}

export default function LibraryPanel({ id, params, update }: PanelProps) {
  const { t, num, compact } = useI18n();
  const scope = state.use((s) => s.selection);
  const collections = useCollections();
  const sources = useSources();
  const filters = saved.use((s) => s.filters);
  const [wanted, setWanted] = useState("");
  /** The entry whose actions are unfolded. */
  const [unfolded, setUnfolded] = useState<string | null>(null);
  useEffect(() => void loadSaved(), []);

  const options = params.options ?? {};
  const tree = useMemo(() => buildTree(collections.data ?? []), [collections.data]);
  const found = useMemo(() => search(tree, wanted), [tree, wanted]);
  const matches = (name: string) => name.toLowerCase().includes(wanted.trim().toLowerCase());
  const publicOnes = [...(sources.data ?? []), { id: "masters", name: t("games.masters"), games: null }].filter((s) => matches(s.name));
  const own = filters.filter((f) => matches(f.name));
  const toggleActions = (key: string) => setUnfolded(unfolded === key ? null : key);
  const everything = tree.reduce((n, c) => n + c.total, 0);

  // A saved filter that is in use is highlighted instead of its database.
  const filterInUse = filters.some((f) => same(f, scope));

  const folder = (node: TreeNode): ReactNode => {
    const key = `folder-${node.id}`;
    const closed = options[key] === true && !wanted;
    return (
      <li key={node.id}>
        <Entry
          name={node.name}
          count={num(node.total)}
          depth={node.depth}
          current={scope.source === "mine" && scope.filter.collection === node.id && !filterInUse}
          onOpen={() => show({ source: "mine", filter: { collection: node.id } }, id)}
          fold={node.children.length ? { closed, toggle: () => update({ options: { ...options, [key]: !closed } }) } : undefined}
          actions={{ open: unfolded === key, toggle: () => toggleActions(key) }}
          collection={node}
        />
        {unfolded === key && <FolderActions node={node} onDone={() => setUnfolded(null)} />}
        {node.children.length > 0 && !closed && <ul>{node.children.map(folder)}</ul>}
      </li>
    );
  };

  const failed = collections.error ?? sources.error;
  return (
    <Panel>
      <div className="relative shrink-0 px-2.5 pt-2.5 pb-1">
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-5 mt-[3px] size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" className="h-7 pl-7.5" aria-label={t("games.searchDatabases")} placeholder={t("games.searchDatabases")} value={wanted} onChange={(e) => setWanted(e.target.value)} />
      </div>
      {failed ? (
        <Message action={{ label: t("common.retry"), run: () => (collections.reload(), sources.reload()) }}>{t("common.failed", { reason: failed.message })}</Message>
      ) : (
        <nav aria-label={t("games.databases")} className="min-h-0 flex-1 overflow-y-auto pb-3" onKeyDown={walk}>
          {(!wanted || found.length > 0) && (
            <Section
              title={t("games.myDatabases")}
              action={
                <Button variant="ghost" size="icon" className="-my-1 size-6" aria-label={t("games.newDatabase")} title={t("games.newDatabase")} onClick={() => openDialog({ type: "database" })}>
                  <Plus />
                </Button>
              }
            >
              {!wanted && tree.length > 1 && <li><Entry name={t("games.allMine")} count={num(everything)} current={scope.source === "mine" && scope.filter.collection === undefined && !filterInUse} onOpen={() => show({ source: "mine", filter: {} }, id)} /></li>}
              {found.map(folder)}
            </Section>
          )}
          {publicOnes.length > 0 && (
            <Section title={t("games.publicDatabases")}>
              {publicOnes.map((s) => (
                <li key={s.id}>
                  <Entry
                    name={s.name}
                    chip={s.id}
                    count={s.games === null ? t("games.live") : compact(s.games)}
                    title={s.games === null ? t("games.mastersHint") : t("common.total", { count: s.games })}
                    current={s.id === scope.source && !filterInUse}
                    onOpen={() => (s.games === null ? openPanel("explorer", { source: s.id }) : show({ source: s.id, filter: {} }, id))}
                  />
                </li>
              ))}
            </Section>
          )}
          {(own.length > 0 || !wanted) && (
            <Section title={t("games.savedFilters")}>
              {own.length ? (
                own.map((f) => (
                  <li key={f.id}>
                    <SavedEntry filter={f} current={same(f, scope)} unfolded={unfolded === f.id} toggle={() => toggleActions(f.id)} onOpen={() => show(f, id)} />
                  </li>
                ))
              ) : (
                <li className="px-3 py-1 text-muted-foreground">{t("games.noSavedFilters")}</li>
              )}
            </Section>
          )}
          {wanted && !found.length && !publicOnes.length && !own.length && <p className="px-3 py-6 text-center text-muted-foreground">{t("games.nothingFound", { text: wanted })}</p>}
        </nav>
      )}
      <footer className="shrink-0 border-t border-border">
        <Jobs />
        <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2 p-2.5">
          <Button onClick={() => openDialog({ type: "import" })}>{t("games.importFiles")}</Button>
          <Button onClick={() => openDialog({ type: "account" })}>{t("games.fromAccount")}</Button>
        </div>
      </footer>
    </Panel>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="pt-2.5">
      <header className="flex h-6 items-center justify-between pr-2 pl-3">
        <h3 className="heading">{title}</h3>
        {action}
      </header>
      <ul>{children}</ul>
    </section>
  );
}

interface EntryProps {
  name: string;
  count: string;
  title?: string;
  chip?: string;
  depth?: number;
  current: boolean;
  onOpen: () => void;
  fold?: { closed: boolean; toggle: () => void };
  actions?: { open: boolean; toggle: () => void };
  /** Games can be dropped on a database of the user. */
  collection?: TreeNode;
}

function Entry({ name, count, title, chip, depth = 0, current, onOpen, fold, actions, collection }: EntryProps) {
  const { t } = useI18n();
  const [over, setOver] = useState(false);
  const accept = (e: DragEvent) => {
    const batch = collection && draggedGames(e);
    if (!batch) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = batch.query.source === "mine" ? "move" : "copy";
    setOver(true);
  };
  const drop = (e: DragEvent) => {
    setOver(false);
    const batch = draggedGames(e);
    if (!batch || !collection) return;
    e.preventDefault();
    e.stopPropagation();
    void transfer(batch, collection.id, collection.name);
  };
  return (
    <div
      className={cn("group/entry relative flex h-6.5 items-center hover:bg-muted", current && "bg-selected hover:bg-selected", over && "bg-selected outline-2 -outline-offset-2 outline-ring outline-dashed")}
      onDragEnter={accept}
      onDragOver={accept}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={drop}
    >
      <button
        type="button"
        data-entry=""
        aria-current={current ? "true" : undefined}
        title={title ?? name}
        style={{ paddingLeft: 12 + depth * 14 }}
        className={cn("flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 pr-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", current && "font-semibold", actions && "group-focus-within/entry:pr-8 group-hover/entry:pr-8", actions?.open && "pr-8")}
        onClick={onOpen}
        onKeyDown={(e) => {
          const wanted = { ArrowLeft: true, ArrowRight: false }[e.key];
          if (wanted === undefined) return;
          // Without this the active board would step through its game.
          e.stopPropagation();
          if (fold && fold.closed !== wanted) fold.toggle();
        }}
      >
        <span className="truncate">{name}</span>
        {chip && <Chip kind={chip} />}
        <span className="ml-auto font-normal text-muted-foreground">{count}</span>
      </button>
      {fold && (
        <button
          type="button"
          tabIndex={-1}
          aria-expanded={!fold.closed}
          aria-label={t("games.subfolders", { name })}
          style={{ left: depth * 14 - 2 }}
          className="absolute grid h-full w-3.5 cursor-pointer place-items-center text-muted-foreground hover:text-foreground"
          onClick={fold.toggle}
        >
          {fold.closed ? <ChevronRight className="size-3" /> : <ChevronDown className="size-3" />}
        </button>
      )}
      {actions && (
        <button
          type="button"
          aria-expanded={actions.open}
          aria-label={t("games.actionsFor", { name })}
          title={t("games.actions")}
          className={cn("absolute right-1.5 grid size-5.5 cursor-pointer place-items-center rounded text-muted-foreground opacity-0 outline-none group-focus-within/entry:opacity-100 group-hover/entry:opacity-100 hover:bg-border hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", actions.open && "opacity-100")}
          onClick={actions.toggle}
        >
          <Ellipsis className="size-3.5" />
        </button>
      )}
    </div>
  );
}

const Actions = ({ children }: { children: ReactNode }) => <div className="grid gap-0.5 border-y border-border bg-muted/60 px-2 py-1.5">{children}</div>;
const Action = ({ icon, children, onClick, disabled }: { icon: ReactNode; children: ReactNode; onClick: () => void; disabled?: boolean }) => (
  <Button variant="ghost" className="justify-start text-foreground hover:bg-border/60 [&_svg]:text-muted-foreground" disabled={disabled} onClick={onClick}>
    {icon}
    {children}
  </Button>
);

/** One line for a name: Enter saves, Escape gives up. */
function NameForm({ label, initial = "", onSave, onCancel }: { label: string; initial?: string; onSave: (name: string) => Promise<unknown>; onCancel: () => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.select(), []);
  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      await onSave(name.trim());
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onCancel();
      }}
    >
      <Input ref={field} autoFocus className="h-7 px-2" aria-label={label} placeholder={label} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      <Button type="submit" variant="default" disabled={busy || !name.trim()}>
        {t("common.save")}
      </Button>
      <Button variant="ghost" size="icon" aria-label={t("common.cancel")} onClick={onCancel}>
        <X />
      </Button>
    </form>
  );
}

function FolderActions({ node, onDone }: { node: TreeNode; onDone: () => void }) {
  const { t } = useI18n();
  const [naming, setNaming] = useState(false);
  const [exporting, setExporting] = useState(false);
  const save = async () => {
    const name = fileName(node.name);
    setExporting(true);
    try {
      download(name, await api.exportGames({ source: "mine", filter: { collection: node.id } }));
      notify(node.total === 1 ? t("games.exportedOne", { name }) : t("games.exported", { count: node.total, name }));
      onDone();
    } catch (e) {
      fail(e);
    } finally {
      setExporting(false);
    }
  };
  return (
    <Actions>
      {naming ? (
        <NameForm
          label={t("games.subfolderName")}
          onCancel={() => setNaming(false)}
          onSave={async (name) => {
            await api.createCollection(name, node.id);
            refresh();
            onDone();
          }}
        />
      ) : (
        <Action icon={<FolderPlus />} onClick={() => setNaming(true)}>
          {t("games.newSubfolder")}
        </Action>
      )}
      <Action
        icon={<Pencil />}
        onClick={() => {
          onDone();
          openDialog({ type: "rename", id: node.id, name: node.name });
        }}
      >
        {t("common.rename")}
      </Action>
      <Action icon={<Download />} disabled={exporting || !node.total} onClick={() => void save()}>
        {t(exporting ? "games.exporting" : "games.exportPgn")}
      </Action>
      <Action
        icon={<Trash2 />}
        onClick={() => {
          onDone();
          openDialog({ type: "deleteDatabase", id: node.id, name: node.name, games: node.games });
        }}
      >
        {t("common.delete")}
      </Action>
    </Actions>
  );
}

function SavedEntry({ filter, current, unfolded, toggle, onOpen }: { filter: SavedFilter; current: boolean; unfolded: boolean; toggle: () => void; onOpen: () => void }) {
  const { t, num } = useI18n();
  const revision = state.use((s) => s.revision);
  const [naming, setNaming] = useState(false);
  const count = useRemote(`${JSON.stringify([filter.source, filter.filter])} ${revision}`, (signal) => api.games({ source: filter.source, filter: filter.filter, sort: "date", descending: true, limit: 1, offset: 0 }, signal));
  return (
    <>
      <Entry name={filter.name} chip={filter.source} count={count.data ? num(count.data.total) : count.error ? "–" : ""} current={current} onOpen={onOpen} actions={{ open: unfolded, toggle }} />
      {unfolded && (
        <Actions>
          {naming ? (
            <NameForm
              label={t("games.filterName")}
              initial={filter.name}
              onCancel={() => setNaming(false)}
              onSave={async (name) => {
                await renameFilter(filter.id, name);
                setNaming(false);
                toggle();
              }}
            />
          ) : (
            <Action icon={<Pencil />} onClick={() => setNaming(true)}>
              {t("common.rename")}
            </Action>
          )}
          <Action icon={<Trash2 />} onClick={() => void deleteFilter(filter.id)}>
            {t("games.deleteFilter")}
          </Action>
        </Actions>
      )}
    </>
  );
}
