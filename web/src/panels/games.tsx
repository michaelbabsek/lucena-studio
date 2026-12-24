import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, Copy, Download, FolderInput, MessageSquareText, Plus, Search, SlidersHorizontal, Trash2, X } from "lucide-react";
import { type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { copy, fail, openGame } from "@/lib/actions";
import { type GameRow, type Sort, api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useWidth } from "@/lib/width";
import { useCollections, useSources } from "@/lib/data";
import { START_FEN, fenAt } from "@/lib/game";
import { type Key, useI18n } from "@/lib/i18n";
import { notify, openDialog, state, useBoard } from "@/lib/state";
import { Button } from "@/ui/button";
import { Checkbox, Select } from "@/ui/field";
import { asPlayer } from "@/lib/me";
import { changeFilter, chips, clean, fileName, filterWords, setScope, useOwnGames } from "./games-filters";
import { DraftInput, FilterForm } from "./games-form";
import { type Query, useGameRows } from "./games-rows";
import { ALL, NONE, countSelected, isSelected, mark, toggle } from "./games-selection";
import { PointsMark, SideMark, ownView, sortFor } from "./games-view";
import { type Batch, batchIds, endDrag, exportBatch, startDrag, transfer } from "./games-transfer";
import { buildTree, flatten } from "./library-tree";
import { Footer, Message, Panel, Toolbar } from "./shared";
import type { PanelProps } from "./types";

const ROW = 25;
const HEAD = 28;
/** Copying more games than this as text is a job for the export. */
const MAX_COPY = 200;

interface Column {
  id: string;
  label?: Key;
  sort?: Sort;
  width: string;
  /** Shown from this window width on (and below `until`). */
  from?: number;
  until?: number;
  right?: boolean;
  cell: (game: GameRow, date: (iso: string) => string, names: readonly string[]) => ReactNode;
}

const RESULT: Record<string, string> = { "1-0": "1–0", "0-1": "0–1", "1/2-1/2": "½–½" };

const COLUMNS: Column[] = [
  { id: "result", label: "games.res", sort: "result", width: "42px", cell: (g) => RESULT[g.result] ?? "*" },
  { id: "white", label: "common.white", sort: "white", width: "minmax(0,1.2fr)", cell: (g) => g.white || "?" },
  { id: "whiteElo", label: "games.elo", sort: "whiteElo", width: "42px", from: 500, right: true, cell: (g) => g.whiteElo },
  { id: "black", label: "common.black", sort: "black", width: "minmax(0,1.2fr)", cell: (g) => g.black || "?" },
  { id: "blackElo", label: "games.elo", sort: "blackElo", width: "42px", from: 500, right: true, cell: (g) => g.blackElo },
  { id: "note", width: "14px", from: 560, cell: (g) => g.annotated && <MessageSquareText aria-hidden="true" className="size-3.5 text-muted-foreground" /> },
  { id: "eco", label: "games.eco", sort: "eco", width: "38px", from: 700, cell: (g) => g.eco },
  { id: "event", label: "games.event", sort: "event", width: "minmax(0,1.5fr)", from: 820, cell: (g) => g.event },
  { id: "moves", label: "games.moves", sort: "moves", width: "50px", from: 600, right: true, cell: (g) => Math.ceil(g.plies / 2) },
  { id: "date", label: "games.date", sort: "date", width: "90px", from: 400, right: true, cell: (g, date) => date(g.date) },
  { id: "year", label: "games.year", sort: "date", width: "46px", until: 400, right: true, cell: (g) => g.date.slice(0, 4) },
];

/** Own games: the user against someone. Games of others in the same folder keep both names. */
const OWN_COLUMNS: Column[] = [
  { id: "result", label: "games.res", sort: "result", width: "34px", cell: (g, _, names) => (ownView(g, names) ? <PointsMark points={ownView(g, names)?.points ?? null} /> : (RESULT[g.result] ?? "*")) },
  { id: "side", width: "12px", cell: (g, _, names) => ((own) => own && <SideMark side={own.side} />)(ownView(g, names)) },
  { id: "opponent", label: "games.opponent", sort: "opponent", width: "minmax(0,1.6fr)", cell: (g, _, names) => ownView(g, names)?.opponent ?? `${g.white || "?"} – ${g.black || "?"}` },
  { id: "opponentElo", label: "games.theirElo", sort: "opponentElo", width: "76px", from: 330, right: true, cell: (g, _, names) => ownView(g, names)?.opponentElo },
  { id: "ownElo", label: "games.myElo", sort: "ownElo", width: "70px", from: 440, right: true, cell: (g, _, names) => ownView(g, names)?.ownElo },
  ...COLUMNS.filter((c) => !/^(result|white|black)/.test(c.id)),
];

/** Large values are the interesting ones, names read from A to Z. */
const DESCENDING: ReadonlySet<Sort> = new Set(["date", "whiteElo", "blackElo", "opponentElo", "ownElo", "moves"]);

/** How the game went for the player who is searched for. */
function outcome(game: GameRow, player: string | undefined): string | undefined {
  if (!player || (game.result !== "1-0" && game.result !== "0-1")) return undefined;
  const wanted = player.replaceAll('"', "").toLowerCase();
  const has = (name: string) => name.toLowerCase().includes(wanted);
  const [white, black] = [has(game.white), has(game.black)];
  if (white === black) return undefined;
  return white === (game.result === "1-0") ? "text-good" : "text-destructive";
}

export default function GamesPanel({ params, update }: PanelProps) {
  const { t, num, date } = useI18n();
  const scope = state.use((s) => s.selection);
  const sources = useSources().data;
  const collections = useCollections().data;
  const tree = useMemo(() => flatten(buildTree(collections ?? [])), [collections]);

  const options = params.options ?? {};
  const setOptions = (change: Record<string, string | number | boolean>) => update({ options: { ...options, ...change } });
  const names = useOwnGames();
  const own = names.length > 0;
  const sort = sortFor((options.sort as Sort | undefined) ?? "date", own);
  const descending = options.descending !== false;
  const position = Number(options.position) || undefined;
  const [form, setForm] = useState(false);

  // The start position is in every game, so it is no filter.
  const linked = useBoard(position ?? 0);
  const fen = useDeferredValue(fenAt(linked.tree, linked.path));
  const liveFen = position && fen !== START_FEN ? fen : undefined;
  const fixed = useMemo(() => ({ source: scope.source, filter: clean({ ...scope.filter, ...(liveFen && { fen: liveFen }) }, own) }), [scope, liveFen, own]);
  const query: Query = useMemo(() => ({ source: fixed.source, filter: { ...fixed.filter, ...(own && { me: asPlayer(names) }) }, sort, descending }), [fixed, own, names, sort, descending]);

  const list = useRef<HTMLDivElement>(null);
  const [attach, width] = useWidth(list);
  const listId = useId();
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const rows = useGameRows(query, ...range);
  const { total } = rows;
  const virtual = useVirtualizer({
    count: total,
    getScrollElement: () => list.current,
    estimateSize: () => ROW,
    overscan: 12,
    paddingStart: HEAD,
    scrollPaddingStart: HEAD,
  });
  /** Still showing the games of the previous filter. */
  const stale = rows.shown !== undefined && rows.shown !== JSON.stringify(query);
  const items = virtual.getVirtualItems();
  const [first, last] = [items[0]?.index ?? 0, items.at(-1)?.index ?? 0];
  useEffect(() => setRange([first, last]), [first, last]);

  const [selection, setSelection] = useState(NONE);
  const [cursor, setCursor] = useState<number | null>(null);
  const anchor = useRef(0);
  const [target, setTarget] = useState(false);
  const [busy, setBusy] = useState<Key | null>(null);

  // Another order keeps the selected games, another filter does not: unseen games would stay selected.
  // Changed games drop it as well, they may be gone.
  const revision = state.use((s) => (s.selection.source === "mine" ? s.revision : 0));
  const filterKey = `${JSON.stringify(fixed)} ${revision}`;
  useEffect(() => setSelection(NONE), [filterKey]);
  useLayoutEffect(() => {
    list.current?.scrollTo({ top: 0 });
    setCursor(null);
    anchor.current = 0;
  }, [rows.shown]);

  const columns = (own ? OWN_COLUMNS : COLUMNS).filter((c) => width >= (c.from ?? 0) && width < (c.until ?? Infinity));
  const grid: CSSProperties = { gridTemplateColumns: `14px ${columns.map((c) => c.width).join(" ")}` };

  const collection = tree.find((c) => c.id === scope.filter.collection);
  const place = scope.source === "mine" ? (collection?.name ?? t("games.allMine")) : (sources?.find((s) => s.id === scope.source)?.name ?? scope.source);
  const everything = scope.source === "mine" ? (collection?.total ?? tree.reduce((n, c) => n + (c.sample ? 0 : c.games), 0)) : sources?.find((s) => s.id === scope.source)?.games;
  const activeChips = chips(scope.filter, date, own);
  const filtered = activeChips.length > 0 || !!position;
  const count = countSelected(selection, total);
  useEffect(() => {
    if (!count) setTarget(false);
  }, [count]);
  const current = cursor === null ? undefined : rows.row(cursor);
  const mine = scope.source === "mine";
  const batch: Batch = { query, selection: count ? selection : ALL, total };

  const open = (index: number | null, newBoard = false) => {
    const game = index === null ? undefined : rows.row(index);
    if (game) void openGame(scope.source, game.id, { newBoard });
  };
  const run = async (label: Key, work: () => Promise<unknown>) => {
    setBusy(label);
    try {
      await work();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };
  const exportLabel = busy ? t(busy) : count ? t("games.exportSelection") : t("games.exportAll", { count: total });
  const exportGames = () => {
    const single = count === 1 && current && isSelected(selection, current.id) ? current : undefined;
    const name = single ? fileName(single.white.split(",")[0], single.black.split(",")[0], single.date) : fileName(place, ...filterWords(scope.filter), count && !selection.all ? `${count} ${t("common.games")}` : undefined);
    void run("games.exporting", () => exportBatch(batch, name));
  };
  const remove = () => void run("games.collecting", async () => openDialog({ type: "deleteGames", ids: await batchIds(batch) }));
  const copyGames = () =>
    void run("games.collecting", async () => {
      const ids = count ? await batchIds({ ...batch, total: selection.all ? Math.min(total, MAX_COPY + selection.ids.size + 1) : total }) : current ? [current.id] : [];
      if (ids.length > MAX_COPY) return notify(t("games.copyLimit", { count: MAX_COPY }), true);
      if (ids.length) await copy(await (await api.exportGames({ source: scope.source, ids })).text());
    });

  /** Gives all rows between the last chosen one and `index` the same state. */
  const extend = async (index: number, on: boolean) => {
    const [a, b] = [Math.min(anchor.current, index), Math.max(anchor.current, index)];
    try {
      const ids = await rows.ids(a, b + 1);
      setSelection((s) => mark(s, ids, on));
    } catch (e) {
      fail(e);
    }
  };
  const choose = (index: number, how: "toggle" | "extend") => {
    const game = rows.row(index);
    if (how === "extend") void extend(index, true);
    else if (game) setSelection((s) => toggle(s, game.id));
    if (how === "toggle") anchor.current = index;
    setCursor(index);
  };
  const click = (e: MouseEvent, index: number) => {
    if (e.shiftKey) return choose(index, "extend");
    if (e.metaKey || e.ctrlKey) return choose(index, "toggle");
    anchor.current = index;
    setCursor(index);
    open(index);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const page = Math.max(1, Math.floor(((virtual.scrollRect?.height ?? 0) - HEAD) / ROW) - 1);
    const command = e.metaKey || e.ctrlKey;
    const at = cursor ?? -1;
    const to = ({ ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + page, PageUp: at - page, Home: 0, End: total - 1 } as Record<string, number>)[e.key];
    if (to !== undefined && !command && !e.altKey) {
      if (!total) return;
      const index = Math.max(0, Math.min(total - 1, to));
      if (e.shiftKey) {
        if (cursor === null) anchor.current = index;
        void extend(index, true);
      } else anchor.current = index;
      setCursor(index);
      virtual.scrollToIndex(index);
    } else if (e.key === "Enter") open(cursor, command);
    else if (e.key === " " && cursor !== null) choose(cursor, "toggle");
    else if (e.key === "a" && command) setSelection(ALL);
    else if (e.key === "c" && command && (count || current)) copyGames();
    else if (e.key === "Escape" && count) setSelection(NONE);
    else if ((e.key === "Delete" || e.key === "Backspace") && mine && count) remove();
    else return;
    // The board listens to Home and End as well.
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <Panel>
      <Toolbar>
        <Select
          className="max-w-44 min-w-0 font-semibold"
          aria-label={t("games.database")}
          value={mine ? `mine/${scope.filter.collection ?? ""}` : scope.source}
          onChange={(e) => {
            const [source = "mine", id] = e.target.value.split("/");
            setScope({ source, filter: { ...scope.filter, collection: id ? Number(id) : undefined } });
          }}
        >
          <optgroup label={t("games.myDatabases")}>
            <option value="mine/">{t("games.allMine")}</option>
            {tree.map((c) => (
              <option key={c.id} value={`mine/${c.id}`}>
                {"\u2003".repeat(c.depth) + c.name}
              </option>
            ))}
          </optgroup>
          <optgroup label={t("games.publicDatabases")}>
            {sources?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </optgroup>
        </Select>
        <div className="relative w-36 grow @lg:grow-0">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <DraftInput type="search" className="pl-7" aria-label={t(own ? "games.searchOpponent" : "games.searchPlayer")} placeholder={t(own ? "games.searchOpponent" : "games.searchPlayer")} value={scope.filter.player ?? ""} onCommit={(player) => changeFilter({ player })} />
        </div>
        {position && !form && <Chip label={t("games.chipPosition", { number: position })} onRemove={() => setOptions({ position: 0 })} />}
        {activeChips
          // The open form shows everything but a fixed position; the search field shows the player.
          .filter((c) => (form ? c.clears.includes("fen") : !c.clears.includes("player") || (scope.filter.color && !own)))
          .map((c) => (
            <Chip key={c.key} label={t(c.key, c.vars)} onRemove={() => changeFilter(Object.fromEntries(c.clears.map((k) => [k, undefined])))} />
          ))}
        <Button aria-expanded={form} onClick={() => setForm(!form)}>
          {form ? <SlidersHorizontal /> : <Plus />}
          {t("games.filter")}
        </Button>
        <p role="status" className={cn("ml-auto whitespace-nowrap text-muted-foreground transition-opacity delay-100", stale && "opacity-40")}>
          {rows.shown === undefined ? null : filtered && everything !== undefined ? (
            <>
              <b className="font-semibold text-foreground">{num(total)}</b> {t("games.ofTotal", { total: everything })}
            </>
          ) : (
            t("common.total", { count: total })
          )}
        </p>
      </Toolbar>
      {form && <FilterForm scope={scope} fixed={fixed} position={position} onPosition={(board) => setOptions({ position: board ?? 0 })} />}

      {rows.error && !total ? (
        <Message action={{ label: t("common.retry"), run: rows.retry }}>{t("common.failed", { reason: rows.error.message })}</Message>
      ) : rows.shown !== undefined && !total ? (
        filtered ? (
          <Message
            action={{
              label: t("games.clearFilter"),
              run: () => {
                setOptions({ position: 0 });
                setScope({ source: scope.source, filter: { collection: scope.filter.collection } });
              },
            }}
          >
            {t("games.noMatch")}
          </Message>
        ) : (
          <Message action={{ label: t("games.import"), run: () => openDialog({ type: "import" }) }}>{t("games.empty")}</Message>
        )
      ) : (
        <div
          ref={attach}
          role="grid"
          aria-label={t("games.listOf", { name: place })}
          aria-rowcount={total + 1}
          aria-multiselectable="true"
          aria-busy={rows.loading}
          aria-activedescendant={current ? `${listId}-${cursor}` : undefined}
          tabIndex={0}
          onKeyDown={onKeyDown}
          className="group/list relative min-h-24 flex-1 overflow-x-hidden overflow-y-auto outline-none"
        >
          <div role="row" aria-rowindex={1} style={{ ...grid, height: HEAD }} className="sticky top-0 z-10 grid items-center gap-x-2 @md:gap-x-3 border-b border-border bg-card px-2.5">
            <Checkbox
              tabIndex={-1}
              aria-label={t("games.selectAll", { count: total })}
              checked={count > 0 && count === total}
              ref={(box) => {
                if (box) box.indeterminate = count > 0 && count < total;
              }}
              onChange={() => setSelection(count ? NONE : ALL)}
            />
            {columns.map(({ id, label, sort: by, right }) => (
              <span key={id} role="columnheader" aria-sort={by && by === sort ? (descending ? "descending" : "ascending") : undefined} className={cn("flex min-w-0", right && "justify-end")}>
                {label && by && (
                  <button
                    type="button"
                    tabIndex={-1}
                    className={cn("heading flex min-w-0 cursor-pointer items-center gap-0.5 outline-none hover:text-foreground", by === sort && "text-foreground")}
                    onClick={() => setOptions({ sort: by, descending: by === sort ? !descending : DESCENDING.has(by) })}
                  >
                    <span className="truncate">{t(label)}</span>
                    {by === sort && (descending ? <ArrowDown className="size-2.5 shrink-0" /> : <ArrowUp className="size-2.5 shrink-0" />)}
                  </button>
                )}
              </span>
            ))}
          </div>
          <div aria-hidden="true" style={{ height: Math.max(0, virtual.getTotalSize() - HEAD) }} />
          {items.map(({ index, start }) => {
            const game = rows.row(index);
            const selected = !!game && isSelected(selection, game.id);
            return (
              <div
                key={index}
                id={`${listId}-${index}`}
                role="row"
                aria-rowindex={index + 2}
                aria-selected={selected}
                style={{ ...grid, height: ROW, transform: `translateY(${start}px)` }}
                className={cn(
                  "absolute inset-x-0 top-0 grid cursor-default items-center gap-x-2 @md:gap-x-3 border-b border-border/60 px-2.5 select-none hover:bg-muted",
                  selected && "bg-selected hover:bg-selected",
                  index === cursor && "shadow-[inset_2.5px_0_0_var(--primary)] group-focus-visible/list:outline-2 group-focus-visible/list:-outline-offset-2 group-focus-visible/list:outline-ring",
                )}
                draggable={!!game}
                onDragStart={(e) => {
                  if (game) startDrag(e, selected ? batch : { ...batch, selection: mark(NONE, [game.id], true) });
                }}
                onDragEnd={endDrag}
                onClick={(e) => click(e, index)}
              >
                {game ? (
                  <>
                    <Checkbox
                      tabIndex={-1}
                      aria-label={t("games.select", { white: game.white, black: game.black })}
                      checked={selected}
                      onChange={() => {}}
                      onDoubleClick={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (e.shiftKey) {
                          void extend(index, !selected);
                          setCursor(index);
                        } else choose(index, "toggle");
                      }}
                    />
                    {columns.map((c) => {
                      const value = c.cell(game, date, names);
                      return (
                        <span key={c.id} role="gridcell" title={typeof value === "string" && c.width.startsWith("minmax") ? value : undefined} className={cn("truncate", c.right && "text-right", c.id === "result" && !own && outcome(game, scope.filter.player))}>
                          {value}
                        </span>
                      );
                    })}
                  </>
                ) : (
                  <span className="col-span-3 col-start-3 h-2 w-2/3 rounded-full bg-border/70" />
                )}
              </div>
            );
          })}
        </div>
      )}

      {target && <Target mine={mine} tree={tree.filter((c) => c.id !== scope.filter.collection || !mine)} count={count} onClose={() => setTarget(false)} onChoose={(id, name) => transfer(batch, id, name)} onDone={() => setSelection(NONE)} />}
      {total > 0 && (
        <Footer className="flex-wrap gap-y-1.5">
          {count > 0 && (
            <span role="status" className="whitespace-nowrap">
              <b className="font-semibold text-foreground">{num(count)}</b> {t("games.selected")}
            </span>
          )}
          {count < total && (
            <Button aria-label={t("games.selectAll", { count: total })} title={t("games.selectAll", { count: total })} onClick={() => setSelection(ALL)}>
              <span className={cn(count > 0 && "@max-md:hidden")}>{t("games.selectAll", { count: total })}</span>
              {count > 0 && <span className="@md:hidden">{t("games.all")}</span>}
            </Button>
          )}
          {count > 0 && (
            <>
              {count === total && <Button onClick={() => setSelection(NONE)}>{t("games.selectNone")}</Button>}
              <div className="flex">
                <Button variant="ghost" size="icon" aria-expanded={target} aria-label={t(mine ? "games.move" : "games.copy")} title={t(mine ? "games.move" : "games.copy")} onClick={() => setTarget(!target)}>
                  <FolderInput />
                </Button>
                {count <= MAX_COPY && (
                  <Button variant="ghost" size="icon" aria-label={t("games.copyPgn")} title={t("games.copyPgn")} disabled={!!busy} onClick={copyGames}>
                    <Copy />
                  </Button>
                )}
                {mine && (
                  <Button variant="ghost" size="icon" aria-label={t("games.delete")} title={t("games.delete")} disabled={!!busy} onClick={remove}>
                    <Trash2 />
                  </Button>
                )}
              </div>
            </>
          )}
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            {current && (
              <span className="flex">
                <Button onClick={() => open(cursor, true)}>
                  <Plus />
                  {t("games.openNew")}
                </Button>
              </span>
            )}
            <Button variant={count ? "default" : "outline"} disabled={!!busy} aria-label={exportLabel} title={exportLabel} onClick={exportGames}>
              <Download />
              <span className={cn(current && "@max-md:hidden")}>{exportLabel}</span>
            </Button>
          </div>
        </Footer>
      )}
    </Panel>
  );
}

function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  const { t } = useI18n();
  return (
    <span className="flex h-7 max-w-full min-w-0 items-center gap-0.5 rounded-md border border-border bg-selected pl-2.5 font-medium">
      <span className="truncate">{label}</span>
      <button type="button" aria-label={t("games.removeFilter", { name: label })} className="grid size-6 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" onClick={onRemove}>
        <X className="size-3" />
      </button>
    </span>
  );
}

interface TargetProps {
  mine: boolean;
  tree: ReturnType<typeof flatten>;
  count: number;
  onChoose: (id: number, name: string) => Promise<boolean>;
  onDone: () => void;
  onClose: () => void;
}

/** Asks for the database that the games go to. */
function Target({ mine, tree, count, onChoose, onDone, onClose }: TargetProps) {
  const { t } = useI18n();
  const [chosen, setChosen] = useState<number>();
  const [running, setRunning] = useState(false);
  const target = tree.find((c) => c.id === chosen) ?? (tree.length === 1 ? tree[0] : undefined);
  const go = async () => {
    if (!target) return;
    setRunning(true);
    const done = await onChoose(target.id, target.name);
    setRunning(false);
    if (!done) return;
    onDone();
    onClose();
  };
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-muted/60 px-2.5 py-2">
      <label className="flex min-w-0 flex-1 items-center gap-2">
        <span className="whitespace-nowrap">{t(mine ? "games.moveTo" : "games.copyTo", { count })}</span>
        <Select autoFocus className="max-w-60 min-w-24 flex-1" value={target?.id ?? ""} onChange={(e) => setChosen(Number(e.target.value))}>
          {!target && <option value="">{t("games.chooseFolder")}</option>}
          {tree.map((c) => (
            <option key={c.id} value={c.id}>
              {"\u2003".repeat(c.depth) + c.name}
            </option>
          ))}
        </Select>
      </label>
      <Button variant="default" disabled={running || !target} onClick={() => void go()}>
        {t(mine ? "games.moveNow" : "games.copyNow")}
      </Button>
      <Button variant="ghost" onClick={onClose}>
        {t("common.cancel")}
      </Button>
    </div>
  );
}
