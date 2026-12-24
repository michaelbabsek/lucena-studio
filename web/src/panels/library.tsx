import { ChevronDown, ChevronRight, Download, Ellipsis, FolderPlus, Import, Pencil, Search, Table2, Trash2, UserRound, X } from "lucide-react";
import { type DragEvent, type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useFrequentNames } from "@/dialogs/me";
import { download, fail } from "@/lib/actions";
import { type Sort, api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useCollections, useRemote, useSources } from "@/lib/data";
import { type Key, useI18n } from "@/lib/i18n";
import { asPlayer, saveMe, useMe } from "@/lib/me";
import { notify, openDialog, refresh, state } from "@/lib/state";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Input, Select } from "@/ui/field";
import { Menu, MenuItem } from "@/ui/menu";
import { openPanel, openTable } from "@/workspace/dock";
import { FileList } from "./files-list";
import { type SavedFilter, type Scope, changeFilter, chips, deleteFilter, fileName, loadSaved, renameFilter, saved, setScope } from "./games-filters";
import { DraftInput } from "./games-form";
import type { Query } from "./games-rows";
import { draggedGames, transfer } from "./games-transfer";
import { sortFor } from "./games-view";
import { Jobs } from "./library-jobs";
import { type TreeNode, buildTree, flatten } from "./library-tree";
import { Message, Panel } from "./shared";
import type { PanelProps } from "./types";

const same = (a: Scope, b: Scope) => a.source === b.source && JSON.stringify(Object.entries(a.filter).sort()) === JSON.stringify(Object.entries(b.filter).sort());

const ORDERS: { id: string; sort: Sort; descending: boolean; label: Key; own?: boolean }[] = [
  { id: "newest", sort: "date", descending: true, label: "games.newest" },
  { id: "oldest", sort: "date", descending: false, label: "games.oldest" },
  { id: "strongest", sort: "opponentElo", descending: true, label: "games.strongest", own: true },
  { id: "weakest", sort: "opponentElo", descending: false, label: "games.weakest", own: true },
  { id: "myBest", sort: "ownElo", descending: true, label: "games.myHighest", own: true },
  { id: "opponent", sort: "opponent", descending: false, label: "games.byOpponent", own: true },
  { id: "whiteElo", sort: "whiteElo", descending: true, label: "games.byWhiteElo", own: false },
  { id: "white", sort: "white", descending: false, label: "games.byWhite", own: false },
];

/** Arrow keys walk through everything that can be opened, across the sections. */
function walk(e: KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step || !(e.target instanceof Element) || !e.target.matches("[data-entry]")) return;
  const entries = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-entry]")];
  entries[entries.indexOf(e.target as HTMLElement) + step]?.focus();
  e.preventDefault();
}

/** The file explorer: folders above, the games of the chosen one below. A click opens a game on the current board. */
export default function LibraryPanel({ params, update }: PanelProps) {
  const { t, num, compact, date } = useI18n();
  const scope = state.use((s) => s.selection);
  const collections = useCollections();
  const sources = useSources();
  const filters = saved.use((s) => s.filters);
  const names = useMe();
  /** The entry whose actions are unfolded. */
  const [unfolded, setUnfolded] = useState<string | null>(null);
  useEffect(() => void loadSaved(), []);

  const options = params.options ?? {};
  const set = (change: Record<string, string | number | boolean>) => update({ options: { ...options, ...change } });
  const all = useMemo(() => collections.data ?? [], [collections.data]);
  const tree = useMemo(() => buildTree(all.filter((c) => !c.sample)), [all]);
  const samples = useMemo(() => buildTree(all.filter((c) => c.sample)), [all]);
  const toggleActions = (key: string) => setUnfolded(unfolded === key ? null : key);
  const everything = tree.reduce((n, c) => n + c.total, 0);
  // A single folder is the same as "My games", so it is not listed twice.
  const [only] = tree.length === 1 && !tree[0]?.children.length ? tree : [];

  // A saved filter that is in use is highlighted instead of its database.
  const filterInUse = filters.some((f) => same(f, scope));
  const mine = scope.source === "mine";
  const shown = [...flatten(tree), ...flatten(samples)].find((c) => c.id === scope.filter.collection);

  const folder = (node: TreeNode, depth: number): ReactNode => {
    const key = `folder-${node.id}`;
    const closed = options[key] === true;
    return (
      <li key={node.id}>
        <Entry
          name={node.name}
          count={num(node.total)}
          depth={depth}
          current={mine && scope.filter.collection === node.id && !filterInUse}
          onOpen={() => setScope({ source: "mine", filter: { collection: node.id } })}
          fold={node.children.length ? { closed, toggle: () => set({ [key]: !closed }) } : undefined}
          actions={{ open: unfolded === key, toggle: () => toggleActions(key) }}
          collection={node}
        />
        {unfolded === key && <FolderActions node={node} onDone={() => setUnfolded(null)} />}
        {node.children.length > 0 && !closed && <ul>{node.children.map((c) => folder(c, depth + 1))}</ul>}
      </li>
    );
  };

  const own = mine && names.length > 0;
  const orders = ORDERS.filter((o) => o.own === undefined || o.own === own);
  const order = orders.find((o) => o.id === options.order) ?? orders[0];
  const query: Query = useMemo(
    () => ({
      source: scope.source,
      filter: { ...scope.filter, ...(own && { me: asPlayer(names) }) },
      sort: sortFor(order?.sort ?? "date", own),
      descending: order?.descending ?? true,
    }),
    [scope, own, names, order],
  );
  const name = mine ? (shown?.name ?? t("games.allMine")) : (sources.data?.find((s) => s.id === scope.source)?.name ?? scope.source);
  const active = chips(scope.filter, date, own).filter((c) => !c.clears.includes("player") || c.clears.length < 2 || scope.filter.color);
  const clear = Object.keys(scope.filter).some((k) => k !== "collection") ? () => setScope({ source: scope.source, filter: { collection: scope.filter.collection } }) : undefined;

  const failed = collections.error ?? sources.error;
  if (failed) {
    return (
      <Panel>
        <Message action={{ label: t("common.retry"), run: () => (collections.reload(), sources.reload()) }}>{t("common.failed", { reason: failed.message })}</Message>
      </Panel>
    );
  }
  return (
    <Panel>
      <header className="flex h-10 shrink-0 items-center gap-1 border-b border-border pr-1.5 pl-3">
        <h2 className="mr-auto font-semibold">{t("workspace.kind.library")}</h2>
        <Button variant="ghost" size="icon" className="size-7" aria-label={t("games.newDatabase")} title={t("games.newDatabase")} onClick={() => openDialog({ type: "database" })}>
          <FolderPlus />
        </Button>
        <Menu
          trigger={
            <Button className="h-7">
              <Import />
              {t("games.getGames")}
            </Button>
          }
        >
          <MenuItem onClick={() => openDialog({ type: "import" })}>{t("games.importFiles")}</MenuItem>
          <MenuItem onClick={() => openDialog({ type: "account" })}>{t("games.fromAccount")}</MenuItem>
        </Menu>
      </header>
      {!names.length && everything > 0 && <WhoAreYou />}
      <nav aria-label={t("games.databases")} className="max-h-[45%] shrink-0 overflow-y-auto border-b border-border py-1.5" onKeyDown={walk}>
        <ul>
          <li>
            <Entry
              name={t("games.allMine")}
              count={num(everything)}
              current={mine && !filterInUse && (scope.filter.collection === undefined || scope.filter.collection === only?.id)}
              onOpen={() => setScope({ source: "mine", filter: {} })}
              actions={only && { open: unfolded === "only", toggle: () => toggleActions("only") }}
              collection={only}
            />
            {only && unfolded === "only" && <FolderActions node={only} onDone={() => setUnfolded(null)} />}
          </li>
          {!only && tree.map((node) => folder(node, 1))}
        </ul>
        <Section title={t("games.lookUp")}>
          {sources.data?.map((s) => (
            <li key={s.id}>
              <Entry name={s.name} chip={s.id} count={compact(s.games)} title={t("common.total", { count: s.games })} current={s.id === scope.source && !filterInUse} onOpen={() => setScope({ source: s.id, filter: {} })} />
            </li>
          ))}
          <li>
            <Entry name={t("games.masters")} chip="masters" count={t("games.live")} title={t("games.mastersHint")} current={false} onOpen={() => openPanel("explorer", { source: "masters" })} />
          </li>
          {samples.map((node) => folder(node, 0))}
        </Section>
        {filters.length > 0 && (
          <Section title={t("games.savedFilters")}>
            {filters.map((f) => (
              <li key={f.id}>
                <SavedEntry filter={f} current={same(f, scope)} unfolded={unfolded === f.id} toggle={() => toggleActions(f.id)} onOpen={() => setScope(f)} />
              </li>
            ))}
          </Section>
        )}
      </nav>
      <div className="grid shrink-0 gap-1.5 border-b border-border px-2.5 py-2">
        <div className="flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <DraftInput type="search" className="pl-7" aria-label={t(own ? "games.searchOpponent" : "games.searchPlayer")} placeholder={t(own ? "games.searchOpponent" : "games.searchPlayer")} value={scope.filter.player ?? ""} onCommit={(player) => changeFilter({ player })} />
          </div>
          <Button className="h-7 shrink-0" title={t("games.asTableHint")} onClick={openTable}>
            <Table2 />
            {t("games.asTable")}
          </Button>
        </div>
        <Select aria-label={t("games.order")} className="w-full min-w-0" value={order?.id} onChange={(e) => set({ order: e.target.value })}>
          {orders.map((o) => (
            <option key={o.id} value={o.id}>
              {t(o.label)}
            </option>
          ))}
        </Select>
        {active.length > 0 && (
          <p className="flex items-center gap-1 text-muted-foreground">
            <span className="truncate" title={active.map((c) => t(c.key, c.vars)).join(", ")}>
              {active.map((c) => t(c.key, c.vars)).join(", ")}
            </span>
            <Button variant="ghost" size="icon" className="ml-auto size-5.5" aria-label={t("games.clearFilter")} title={t("games.clearFilter")} onClick={clear}>
              <X />
            </Button>
          </p>
        )}
      </div>
      <FileList query={query} name={name} onClear={clear} />
      <Jobs />
    </Panel>
  );
}

/** One question, once: everything else in the program follows from the answer. */
function WhoAreYou() {
  const { t } = useI18n();
  const frequent = useFrequentNames(true).slice(0, 3);
  if (!frequent.length) return null;
  return (
    <section aria-label={t("games.whoAreYou")} className="grid shrink-0 gap-2 border-b border-border bg-selected px-3 py-2.5">
      <h3 className="font-semibold">{t("games.whoAreYou")}</h3>
      <div className="flex flex-wrap gap-1.5">
        {frequent.map(({ name }) => (
          <Button key={name} className="max-w-full" onClick={() => void saveMe([name]).catch(fail)}>
            <UserRound />
            <span className="truncate">{name}</span>
          </Button>
        ))}
        <Button variant="ghost" onClick={() => openDialog({ type: "me" })}>
          {t("games.otherName")}
        </Button>
      </div>
    </section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="pt-2.5">
      <h3 className="heading flex h-6 items-center px-3">{title}</h3>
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
