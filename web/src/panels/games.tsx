import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, Copy, Download, FolderInput, ListChecks, MessageSquareText, Pencil, SquarePlus, Trash2, X } from "lucide-react";
import { type CSSProperties, type ComponentProps, type KeyboardEvent, type MouseEvent, type ReactNode, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { copy, fail, openGame } from "@/lib/actions";
import type { ListedGame, Sort } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useCollections, useSources } from "@/lib/data";
import { type Key, useI18n } from "@/lib/i18n";
import { boardOf, boards, notify, openDialog, state } from "@/lib/state";
import { useWidth } from "@/lib/width";
import { Button } from "@/ui/button";
import { Checkbox, Select } from "@/ui/field";
import { FilterBar } from "./filter-bar";
import { type Translate, speedName } from "./filter-names";
import { EditButton, editGame } from "./games-edit";
import { fileName, filterWords, saveFilter, setScope } from "./games-filters";
import { PlayerRecord } from "./games-record";
import { useGameRows, useRevision } from "./games-rows";
import { type GamesScope, useGamesScope } from "./games-scope";
import { ALL, NONE, countSelected, isSelected, mark, toggle } from "./games-selection";
import { type Batch, allMine, batchIds, batchRefs, endDrag, exportBatch, exportRefs, startDrag, transfer } from "./games-transfer";
import { ResultMark, SideMark, sidedView } from "./games-view";
import { buildTree, flatten } from "./library-tree";
import { savePlayerWho } from "./player-filter-store";
import { PlayerButton } from "./player-link";
import { realName } from "./player-lookup";
import { PersonMenu } from "./player-menu";
import { Footer, Message, Panel, Toolbar } from "./shared";
import type { PanelProps } from "./types";

const ROW = 26;
const HEAD = 26;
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
  /** Beside what the row is about. */
  muted?: boolean;
  /** Whose name the cell shows; the row then offers the player as well. */
  person?: (game: ListedGame) => string | undefined;
  /** The side whose name the cell shows. */
  side?: "white" | "black";
  cell: (game: ListedGame, i18n: { date: (iso: string) => string; t: Translate }) => ReactNode;
}

const RESULT: Column = { id: "result", label: "games.res", sort: "result", width: "34px", cell: (g) => <ResultMark game={g} /> };
const DETAILS: Column[] = [
  { id: "note", width: "14px", from: 560, cell: (g) => g.annotated && <MessageSquareText aria-hidden="true" className="size-3.5" />, muted: true },
  { id: "eco", label: "games.eco", sort: "eco", width: "34px", from: 440, muted: true, cell: (g) => g.eco },
  { id: "event", label: "games.event", sort: "event", width: "minmax(0,1.5fr)", from: 560, muted: true, cell: (g) => g.event },
  { id: "round", label: "games.round", width: "46px", from: 1080, muted: true, cell: (g) => (/^[?-]*$/.test(g.round) ? "" : g.round) },
  { id: "speed", label: "games.speed", width: "82px", from: 960, muted: true, cell: (g, { t }) => g.speed && speedName(g.speed, t) },
  { id: "moves", label: "games.moves", sort: "moves", width: "50px", from: 700, right: true, muted: true, cell: (g) => Math.ceil(g.plies / 2) },
  { id: "date", label: "games.date", sort: "date", width: "90px", from: 400, right: true, muted: true, cell: (g, { date }) => date(g.date) },
  { id: "year", label: "games.year", sort: "date", width: "46px", until: 400, right: true, muted: true, cell: (g) => g.date.slice(0, 4) },
];

const COLUMNS: Column[] = [
  RESULT,
  { id: "white", label: "common.white", sort: "white", width: "minmax(0,1.2fr)", side: "white", person: (g) => g.white, cell: (g) => g.white || "?" },
  { id: "whiteElo", label: "games.elo", sort: "whiteElo", width: "42px", from: 500, right: true, muted: true, cell: (g) => g.whiteElo },
  { id: "black", label: "common.black", sort: "black", width: "minmax(0,1.2fr)", side: "black", person: (g) => g.black, cell: (g) => g.black || "?" },
  { id: "blackElo", label: "games.elo", sort: "blackElo", width: "42px", from: 500, right: true, muted: true, cell: (g) => g.blackElo },
  ...DETAILS,
];

/** The games of one player: that player against someone. Games of others in the same folder keep both names. */
const PLAYER_COLUMNS: Column[] = [
  RESULT,
  { id: "side", width: "10px", cell: (g) => g.side && <SideMark side={g.side} /> },
  { id: "opponent", label: "games.opponent", sort: "opponent", width: "minmax(0,1.6fr)", person: (g) => sidedView(g)?.opponent, cell: (g) => (g.side ? sidedView(g)?.opponent || "?" : `${g.white || "?"} – ${g.black || "?"}`) },
  { id: "opponentElo", label: "games.elo", sort: "opponentElo", width: "42px", from: 330, right: true, cell: (g) => sidedView(g)?.opponentElo },
  { id: "ownElo", label: "games.ownElo", sort: "ownElo", width: "72px", from: 860, right: true, muted: true, cell: (g) => sidedView(g)?.ownElo },
  ...DETAILS,
];

/** Large values are the interesting ones, names read from A to Z. */
const DESCENDING: ReadonlySet<Sort> = new Set(["date", "whiteElo", "blackElo", "opponentElo", "ownElo", "moves"]);

/** Opens a game of the list, that of a player with the player's colour at the bottom. */
async function openRow({ source, id, side }: ListedGame, turned: boolean, newBoard: boolean) {
  await openGame(source, id, { newBoard });
  const { active } = state.get();
  const { origin, flipped } = boardOf(active);
  if (turned && side && origin?.source === source && origin.id === id && flipped !== (side === "black")) boards.flip(active);
}

export default function GamesPanel(props: PanelProps) {
  const { t, num, date } = useI18n();
  const scope = useGamesScope(props);
  const { who, query, place, filter, filtered, position } = scope;
  const { sort, descending } = query;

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
  const collections = useCollections().data;
  const tree = useMemo(() => flatten(buildTree(collections ?? [])), [collections]);
  const [target, setTarget] = useState(false);
  const [busy, setBusy] = useState<Key | null>(null);

  // Another order keeps the selected games, another filter does not: unseen games would stay selected.
  // Changed games drop it as well, they may be gone.
  const filterKey = `${JSON.stringify([scope.of, scope.fixed])} ${useRevision(query)}`;
  useEffect(() => setSelection(NONE), [filterKey]);
  useLayoutEffect(() => {
    list.current?.scrollTo({ top: 0 });
    setCursor(null);
    anchor.current = 0;
  }, [rows.shown]);

  const columns = (scope.opponents ? PLAYER_COLUMNS : COLUMNS).filter((c) => width >= (c.from ?? 0) && width < (c.until ?? Infinity));
  const grid: CSSProperties = { gridTemplateColumns: `14px ${columns.map((c) => c.width).join(" ")}` };

  const count = countSelected(selection, total);
  useEffect(() => {
    if (!count) setTarget(false);
  }, [count]);
  const current = cursor === null ? undefined : rows.row(cursor);
  const batch: Batch = { query, selection, total };
  const mine = allMine(batch);
  /** The only selected game. */
  const one = count === 1 ? (selection.all ? rows.row(0) : [...selection.games.values()][0]) : undefined;
  const all = total === 1 ? t("games.oneGame") : t("common.total", { count: total });
  const summary = filtered && scope.everything !== undefined ? `${num(total)} ${t("games.ofTotal", { total: scope.everything })}` : all;

  const open = (index: number | null, newBoard = false) => {
    const game = index === null ? undefined : rows.row(index);
    if (game) void openRow(game, !!who, newBoard);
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
  const exportGames = (what: Batch) => {
    const chosen = countSelected(what.selection, total);
    const single = chosen === 1 && current && isSelected(what.selection, current) ? current : undefined;
    const name = single ? fileName(single.white.split(",")[0], single.black.split(",")[0], single.date) : fileName(place, ...filterWords(filter), what.selection.all ? undefined : `${chosen} ${t("common.games")}`);
    void run("games.exporting", () => exportBatch(what, name));
  };
  const remove = () => void run("games.collecting", async () => openDialog({ type: "deleteGames", ids: await batchIds(batch) }));
  const copyGames = () =>
    void run("games.collecting", async () => {
      const games = count ? await batchRefs({ ...batch, total: selection.all ? Math.min(total, MAX_COPY + selection.games.size + 1) : total }) : current ? [current] : [];
      if (games.length > MAX_COPY) return notify(t("games.copyLimit", { count: MAX_COPY }), true);
      if (games.length) await copy(await (await exportRefs(games)).text());
    });

  /** Gives all rows between the last chosen one and `index` the same state. */
  const extend = async (index: number, on: boolean) => {
    const [a, b] = [Math.min(anchor.current, index), Math.max(anchor.current, index)];
    try {
      const games = await rows.refs(a, b + 1);
      setSelection((s) => mark(s, games, on));
    } catch (e) {
      fail(e);
    }
  };
  const choose = (index: number, how: "toggle" | "extend") => {
    const game = rows.row(index);
    if (how === "extend") void extend(index, true);
    else if (game) setSelection((s) => toggle(s, game));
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
      // The buttons of a row are only there while it is the current one.
      list.current?.focus({ preventScroll: true });
      virtual.scrollToIndex(index);
    } else if (e.key === "Enter") open(cursor, command);
    else if (e.key === " " && cursor !== null) choose(cursor, "toggle");
    else if (e.key === "e" && !command && !e.altKey && editGame(one ?? current)) {
      // The window for it is open now.
    } else if (e.key === "a" && command) setSelection(ALL);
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
      <Toolbar className="gap-y-1.5">
        <div className="flex min-w-20 flex-1 @3xl:max-w-56 @3xl:flex-none">{who ? <PersonMenu who={who} onWho={(next) => savePlayerWho(who, next)} /> : <Place scope={scope} tree={tree} />}</div>
        <div className="order-last flex min-w-0 basis-full flex-wrap items-center gap-2 @3xl:order-none @3xl:flex-1 @3xl:basis-0 @3xl:flex-nowrap">
          {who && <PlayerRecord query={query} listed={rows} filter={filter} onFilter={scope.setFilter} className="w-52 max-w-full shrink-0" />}
          <div className="min-w-40 flex-1">
            <FilterBar
              of={scope.of}
              filter={filter}
              onChange={scope.setFilter}
              view={scope.view}
              position={position}
              onPosition={scope.setPosition}
              onSave={who ? undefined : (name) => void saveFilter(name, { source: scope.of.source ?? "mine", filter: scope.fixed })}
            />
          </div>
        </div>
        <div className="ml-auto flex shrink-0 items-center">
          {current && (
            <Tool label={t("games.openNew")} className="@max-sm:hidden" onClick={() => open(cursor, true)}>
              <SquarePlus />
            </Tool>
          )}
          <Tool label={t("games.selectAll", { count: total })} className="@max-sm:hidden" disabled={!total || count === total} onClick={() => setSelection(ALL)}>
            <ListChecks />
          </Tool>
          <Tool label={t("games.exportAll", { count: total })} disabled={!total || !!busy} onClick={() => exportGames({ ...batch, selection: ALL })}>
            <Download />
          </Tool>
          <p role="status" title={summary} className={cn("ml-1.5 font-semibold transition-opacity delay-100", stale && "opacity-40")}>
            {rows.shown !== undefined && (
              <>
                <span aria-hidden="true">{num(total)}</span>
                <span className="sr-only">{summary}</span>
              </>
            )}
          </p>
        </div>
      </Toolbar>

      {rows.error && !total ? (
        <Message action={{ label: t("common.retry"), run: rows.retry }}>{t("common.failed", { reason: rows.error.message })}</Message>
      ) : rows.shown !== undefined && !total ? (
        filtered ? (
          <Message action={{ label: t("games.clearFilter"), run: scope.clear }}>{t("games.noMatch")}</Message>
        ) : who || scope.of.source !== "mine" ? (
          <Message>{t("games.empty")}</Message>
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
          <div role="row" aria-rowindex={1} style={{ ...grid, height: HEAD }} className="sticky top-0 z-10 grid items-center gap-x-2 border-b border-border/70 bg-card pr-2.5 pl-1 @md:gap-x-3 [&>*:nth-child(2)]:-ml-1">
            <Checkbox
              tabIndex={-1}
              className={cn(QUIET, "group-hover/list:opacity-100 group-focus-visible/list:opacity-100", count > 0 && "opacity-100")}
              aria-label={t("games.selectAll", { count: total })}
              checked={count > 0 && count === total}
              ref={(box) => {
                if (box) box.indeterminate = count > 0 && count < total;
              }}
              onChange={() => setSelection(count ? NONE : ALL)}
            />
            {columns.map(({ id, label, sort: by, right }) => (
              <span key={id} role="columnheader" aria-sort={by && by === sort ? (descending ? "descending" : "ascending") : undefined} className={cn("flex min-w-0", right && "justify-end")}>
                {label && !by && <span className="heading truncate">{t(label)}</span>}
                {label && by && (
                  <button
                    type="button"
                    tabIndex={-1}
                    className={cn("heading flex min-w-0 cursor-pointer items-center gap-0.5 outline-none hover:text-foreground", by === sort && "text-foreground")}
                    onClick={() => scope.setSort(by, by === sort ? !descending : DESCENDING.has(by))}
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
            const selected = !!game && isSelected(selection, game);
            return (
              <div
                key={index}
                id={`${listId}-${index}`}
                role="row"
                aria-rowindex={index + 2}
                aria-selected={selected}
                style={{ ...grid, height: ROW, transform: `translateY(${start}px)` }}
                className={cn(
                  "group/row absolute inset-x-0 top-0 grid cursor-default items-center gap-x-2 pr-2.5 pl-1 select-none hover:bg-muted @md:gap-x-3 [&>*:nth-child(2)]:-ml-1",
                  selected && "bg-selected hover:bg-selected",
                  index === cursor && "shadow-[inset_2.5px_0_0_var(--primary)] group-focus-visible/list:outline-2 group-focus-visible/list:-outline-offset-2 group-focus-visible/list:outline-ring",
                )}
                draggable={!!game}
                onDragStart={(e) => {
                  if (game) startDrag(e, selected ? batch : { ...batch, selection: mark(NONE, [game], true) });
                }}
                onDragEnd={endDrag}
                onClick={(e) => click(e, index)}
              >
                {game ? (
                  <>
                    <Checkbox
                      tabIndex={-1}
                      className={cn(QUIET, "group-hover/row:opacity-100", index === cursor && "group-focus-visible/list:opacity-100", count > 0 && "opacity-100")}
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
                      const value = c.cell(game, { date, t });
                      const person = c.person?.(game);
                      // Both names are there, so the one that the result is about stands out.
                      const meant = c.side && c.side === game.side && "font-semibold";
                      if (person && realName(person)) {
                        return (
                          <span key={c.id} role="gridcell" title={person} className="flex min-w-0 items-center gap-0.5">
                            <span className={cn("truncate", meant)}>{value}</span>
                            <PlayerButton name={person} source={game.source} tabIndex={index === cursor ? 0 : -1} className={cn("group-hover/row:grid", index !== cursor && "hidden")} />
                          </span>
                        );
                      }
                      return (
                        <span key={c.id} role="gridcell" title={typeof value === "string" && c.width.startsWith("minmax") ? value : undefined} className={cn("truncate", c.right && "text-right", c.muted && "text-muted-foreground", meant)}>
                          {value}
                        </span>
                      );
                    })}
                    <EditButton game={game} className={width < 400 ? "w-14" : "w-[102px]"} />
                  </>
                ) : (
                  <span className="col-span-3 col-start-3 h-2 w-2/3 rounded-full bg-border/70" />
                )}
              </div>
            );
          })}
        </div>
      )}

      {target && <Target mine={mine} tree={tree.filter((c) => c.id !== filter.collection || !mine)} count={count} onClose={() => setTarget(false)} onChoose={(id, name) => transfer(batch, id, name)} onDone={() => setSelection(NONE)} />}
      {count > 0 && (
        <Footer className="gap-1 py-1">
          <span role="status" className="mr-1 whitespace-nowrap">
            <b className="font-semibold text-foreground">{num(count)}</b> {t("games.selected")}
          </span>
          <Tool label={t("games.selectNone")} onClick={() => setSelection(NONE)}>
            <X />
          </Tool>
          <Tool label={t(mine ? "games.move" : "games.copy")} aria-expanded={target} onClick={() => setTarget(!target)}>
            <FolderInput />
          </Tool>
          {one?.source === "mine" && (
            <Tool label={t("games.edit")} onClick={() => editGame(one)}>
              <Pencil />
            </Tool>
          )}
          {count <= MAX_COPY && (
            <Tool label={t("games.copyPgn")} disabled={!!busy} onClick={copyGames}>
              <Copy />
            </Tool>
          )}
          {mine && (
            <Tool label={t("games.delete")} disabled={!!busy} onClick={remove}>
              <Trash2 />
            </Tool>
          )}
          <Button className="ml-auto min-w-0 shrink" disabled={!!busy} onClick={() => exportGames(batch)}>
            <Download />
            <span className="truncate">{t(busy ?? "games.exportSelection")}</span>
          </Button>
        </Footer>
      )}
    </Panel>
  );
}

/** Hidden until the row is pointed at, chosen or reached with the keys. Fingers cannot point, so they always see it. */
const QUIET = "opacity-0 focus-visible:opacity-100 pointer-coarse:opacity-100";

function Tool({ label, ...props }: ComponentProps<typeof Button> & { label: string }) {
  return <Button variant="ghost" size="icon" aria-label={label} title={label} {...props} />;
}

function Place({ scope, tree }: { scope: GamesScope; tree: ReturnType<typeof flatten> }) {
  const { t } = useI18n();
  const sources = useSources().data;
  const { source } = scope.of;
  return (
    <Select
      className="max-w-44 min-w-0 shrink border-transparent font-semibold hover:bg-muted"
      aria-label={t("games.database")}
      value={source === "mine" ? `mine/${scope.filter.collection ?? ""}` : source}
      onChange={(e) => {
        const [to = "mine", id] = e.target.value.split("/");
        setScope({ source: to, filter: { ...scope.filter, collection: id ? Number(id) : undefined } });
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
