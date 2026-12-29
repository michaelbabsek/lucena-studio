import { ArrowDownUp, ChevronDown, ChevronRight, Download, Ellipsis, FolderPlus, Import, Pencil, Plus, Search, Table2, Trash2, X } from "lucide-react";
import { type DragEvent, type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { download, fail } from "@/lib/actions";
import { type Sort, api } from "@/lib/api";
import { type Book, type BookInfo, fetchBook, useBooks } from "@/lib/books";
import { cn } from "@/lib/cn";
import { useCollections, useRemote, useSources } from "@/lib/data";
import { type Key, useI18n } from "@/lib/i18n";
import { notify, openDialog, refresh, state } from "@/lib/state";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Input } from "@/ui/field";
import { Menu, MenuItem } from "@/ui/menu";
import { exportRepertoires } from "@/workspace/commands";
import { openPanel, openTable } from "@/workspace/dock";
import { LegalLinks } from "@/workspace/legal";
import { filesView } from "@/workspace/files-view";
import { hintOf, showPlayers } from "@/workspace/shortcuts";
import { ManageBook } from "./book-manage";
import { openBook } from "./book-open";
import { FileList } from "./files-list";
import { chipsOf, without } from "./filter-logic";
import { plain } from "./filter-names";
import { type SavedFilter, changeFilter, deleteFilter, fileName, loadSaved, renameFilter, sameScope, saved, setScope } from "./games-filters";
import { DraftInput } from "./games-form";
import type { Query } from "./games-rows";
import { isOnePlayer } from "./games-scope";
import { allMine, draggedGames, transfer } from "./games-transfer";
import { SideDot, sortFor } from "./games-view";
import { Jobs } from "./library-jobs";
import { type TreeNode, buildTree, flatten } from "./library-tree";
import { Message, Panel } from "./shared";
import type { PanelProps } from "./types";

const ORDERS: { id: string; sort: Sort; descending: boolean; label: Key; sided?: boolean }[] = [
  { id: "newest", sort: "date", descending: true, label: "games.newest" },
  { id: "oldest", sort: "date", descending: false, label: "games.oldest" },
  { id: "strongest", sort: "opponentElo", descending: true, label: "games.strongest", sided: true },
  { id: "weakest", sort: "opponentElo", descending: false, label: "games.weakest", sided: true },
  { id: "myBest", sort: "ownElo", descending: true, label: "games.byOwnElo", sided: true },
  { id: "opponent", sort: "opponent", descending: false, label: "games.byOpponent", sided: true },
  { id: "whiteElo", sort: "whiteElo", descending: true, label: "games.byWhiteElo", sided: false },
  { id: "white", sort: "white", descending: false, label: "games.byWhite", sided: false },
];

/** Arrow keys walk through everything that can be opened, across the sections. */
function walk(e: KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step || !(e.target instanceof Element) || !e.target.matches("[data-entry]")) return;
  const entries = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-entry]")];
  entries[entries.indexOf(e.target as HTMLElement) + step]?.focus();
  e.preventDefault();
}

/**
 * The file explorer: folders above, the games of the chosen one below. A click opens a game on the current board. The bar
 * beside it chooses between what the user has made and the databases to look things up in.
 */
export default function LibraryPanel({ params, update }: PanelProps) {
  const { t, num, compact, date } = useI18n();
  const scope = state.use((s) => s.selection);
  const collections = useCollections();
  const sources = useSources();
  const filters = saved.use((s) => s.filters);
  const books = useBooks();
  const personal = filesView.use((s) => s.view === "own");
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
  const filterInUse = filters.some((f) => sameScope(f, scope));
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

  const opponents = isOnePlayer(scope.filter);
  const orders = ORDERS.filter((o) => o.sided === undefined || o.sided === opponents);
  const order = orders.find((o) => o.id === options.order) ?? orders[0];
  const query: Query = useMemo(
    () => ({
      source: scope.source,
      filter: scope.filter,
      sort: sortFor(order?.sort ?? "date", opponents),
      descending: order?.descending ?? true,
    }),
    [scope, opponents, order],
  );
  const name = mine ? (shown?.name ?? t("games.allMine")) : (sources.data?.find((s) => s.id === scope.source)?.name ?? scope.source);
  // The search field shows the player.
  const active = chipsOf(scope.filter, undefined, t, date).filter((c) => c.field !== "player");
  const clear = Object.keys(scope.filter).some((k) => k !== "collection") ? () => setScope({ source: scope.source, filter: { collection: scope.filter.collection } }) : undefined;

  // Without any database there is nothing to list; the user's own games do not belong there.
  const listed = personal || !mine || !!all.find((c) => c.id === scope.filter.collection)?.sample;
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
        <h2 className="mr-auto truncate font-semibold">{t(personal ? "games.own" : "games.lookUp")}</h2>
        {personal && (
          <>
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
          </>
        )}
      </header>
      <nav aria-label={t("games.databases")} className={cn("shrink-0 overflow-y-auto py-1.5", listed ? "max-h-[45%] border-b border-border" : "max-h-full")} onKeyDown={walk}>
        {personal ? (
          <>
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
            <Section title={t("games.repertoires")} add={{ label: t("repertoire.book.new"), run: () => openDialog({ type: "book" }) }} save={books.list?.length ? { label: t("workspace.exportBooks"), run: () => void exportRepertoires() } : undefined}>
              {books.list?.map((b) => (
                <li key={b.id}>
                  <BookEntry book={b} unfolded={unfolded === `book-${b.id}`} toggle={() => toggleActions(`book-${b.id}`)} />
                </li>
              ))}
              {books.list?.length === 0 && <li className="px-3 py-1 text-muted-foreground">{t("games.noRepertoire")}</li>}
            </Section>
            {filters.length > 0 && (
              <Section title={t("games.savedFilters")}>
                {filters.map((f) => (
                  <li key={f.id}>
                    <SavedEntry filter={f} current={sameScope(f, scope)} unfolded={unfolded === f.id} toggle={() => toggleActions(f.id)} onOpen={() => setScope(f)} />
                  </li>
                ))}
              </Section>
            )}
          </>
        ) : (
          <ul>
            <li>
              <Entry name={t("playerLookup.find")} count={hintOf("players")} title={t("playerLookup.findHint")} current={false} onOpen={() => showPlayers()} />
            </li>
            {sources.data?.map((s) => (
              <li key={s.id}>
                <Entry name={s.name} chip={s.id} count={compact(s.games)} title={t("common.total", { count: s.games })} current={s.id === scope.source && !filterInUse} onOpen={() => setScope({ source: s.id, filter: {} })} />
              </li>
            ))}
            <li>
              <Entry name={t("games.masters")} chip="masters" count={t("games.live")} title={t("games.mastersHint")} current={false} onOpen={() => openPanel("explorer", { source: "masters" })} />
            </li>
            {samples.map((node) => folder(node, 0))}
          </ul>
        )}
      </nav>
      {listed && (
        <>
          <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-2.5 py-2">
            <div className="relative min-w-0 flex-1">
              <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <DraftInput type="search" className="pl-7" aria-label={t("games.searchPlayer")} placeholder={t("games.searchPlayer")} value={plain(scope.filter.player ?? "")} onCommit={(player) => changeFilter({ player })} />
            </div>
            <span title={order && t(order.label)} className="relative grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground focus-within:ring-2 focus-within:ring-ring hover:bg-muted hover:text-foreground">
              <ArrowDownUp aria-hidden="true" className="size-3.5" />
              <select aria-label={t("games.order")} className="absolute inset-0 cursor-pointer opacity-0" value={order?.id} onChange={(e) => set({ order: e.target.value })}>
                {orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {t(o.label)}
                  </option>
                ))}
              </select>
            </span>
            <Button variant="ghost" size="icon" aria-label={t("games.asTable")} title={t("games.asTable")} onClick={openTable}>
              <Table2 />
            </Button>
            {active.map(({ field, label, title }) => (
              <button
                key={field}
                type="button"
                aria-label={t("games.removeFilter", { name: title })}
                title={t("games.removeFilter", { name: title })}
                className="flex h-5.5 max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md bg-selected px-1.5 text-xs outline-none hover:bg-border focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setScope({ source: scope.source, filter: without(scope.filter, field, undefined) })}
              >
                <span className="truncate">{label}</span>
                <X aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
              </button>
            ))}
          </div>
          <FileList query={query} name={name} opponents={opponents} onClear={clear} />
        </>
      )}
      <Jobs />
      <LegalLinks className={cn("shrink-0 border-t border-border px-3 py-1.5", !listed && "mt-auto")} />
    </Panel>
  );
}

interface HeadAction {
  label: string;
  run: () => void;
}

function Section({ title, add, save, children }: { title: string; add?: HeadAction; save?: HeadAction; children: ReactNode }) {
  return (
    <section className="pt-2.5">
      <div className="flex h-6 items-center pr-1.5 pl-3">
        <h3 className="heading mr-auto">{title}</h3>
        {save && (
          <Button variant="ghost" size="icon" className="size-5.5" aria-label={save.label} title={save.label} onClick={save.run}>
            <Download />
          </Button>
        )}
        {add && (
          <Button variant="ghost" size="icon" className="size-5.5" aria-label={add.label} title={add.label} onClick={add.run}>
            <Plus />
          </Button>
        )}
      </div>
      <ul>{children}</ul>
    </section>
  );
}

interface EntryProps {
  name: string;
  count?: string;
  /** Stands before the name. */
  mark?: ReactNode;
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

function Entry({ name, count, mark, title, chip, depth = 0, current, onOpen, fold, actions, collection }: EntryProps) {
  const { t } = useI18n();
  const [over, setOver] = useState(false);
  const accept = (e: DragEvent) => {
    const batch = collection && draggedGames(e);
    if (!batch) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = allMine(batch) ? "move" : "copy";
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
        {mark}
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

function BookEntry({ book, unfolded, toggle }: { book: BookInfo; unfolded: boolean; toggle: () => void }) {
  const { t } = useI18n();
  const [full, setFull] = useState<Book>();
  // The list has only the names; for changes and export the moves are needed, too.
  useEffect(() => {
    if (!unfolded) return setFull(undefined);
    let current = true;
    fetchBook(book.id).then((b) => current && setFull(b), fail);
    return () => void (current = false);
  }, [unfolded, book.id, book.revision]);
  return (
    <>
      <Entry name={book.name} mark={<SideDot side={book.side} label={t(`common.${book.side}`)} />} current={false} onOpen={() => openBook(book.id)} actions={{ open: unfolded, toggle }} />
      {full && <ManageBook key={full.revision} book={full} onDone={toggle} />}
    </>
  );
}
