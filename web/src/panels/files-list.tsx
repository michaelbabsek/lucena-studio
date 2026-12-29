// The files of the chosen folder: one line per game, a click puts it on the current board. Several can be selected, moved
// and exported, as in the table.
import { useVirtualizer } from "@tanstack/react-virtual";
import { Download } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { openGame } from "@/lib/actions";
import type { ListedGame, Sort } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { openDialog, state } from "@/lib/state";
import { useWidth } from "@/lib/width";
import { Checkbox } from "@/ui/field";
import { QUIET, SelectionBar, Tool, useGameActions, useSelection } from "./games-actions";
import { EditButton, editGame } from "./games-edit";
import { type Query, useGameRows, useRevision } from "./games-rows";
import { ALL, NONE, isSelected, mark } from "./games-selection";
import { type Batch, endDrag, startDrag } from "./games-transfer";
import { ResultMark, SideMark, sidedView } from "./games-view";
import { Message } from "./shared";

const ROW = 26;
/** With the arrow keys, games passed over quickly are not opened. */
const PAUSE = 180;
const surname = (name: string) => name.split(",")[0] || "?";

interface Props {
  query: Query;
  name: string;
  /** All games are those of one player, who then needs no name in the rows. */
  opponents: boolean;
  onClear?: () => void;
}

export function FileList({ query, name, opponents, onClear }: Props) {
  const { t } = useI18n();
  const active = state.use((s) => s.active);
  const origin = state.use((s) => s.boards[s.active]?.origin);
  const list = useRef<HTMLDivElement>(null);
  const [attach, width] = useWidth(list);
  const listId = useId();
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const rows = useGameRows(query, ...range);
  const { total } = rows;
  const virtual = useVirtualizer({ count: total, getScrollElement: () => list.current, estimateSize: () => ROW, overscan: 12 });
  const items = virtual.getVirtualItems();
  const [first, last] = [items[0]?.index ?? 0, items.at(-1)?.index ?? 0];
  useEffect(() => setRange([first, last]), [first, last]);
  const [cursor, setCursor] = useState<number | null>(null);
  const { selection, setSelection, anchor, extend, toggleRow, tick } = useSelection(rows, `${JSON.stringify([query.source, query.who, query.filter])} ${useRevision(query)}`);
  const batch: Batch = { query, selection, total };
  const actions = useGameActions(batch, { current: cursor === null ? undefined : rows.row(cursor), place: name, filter: query.filter });
  const { count } = actions;
  /** The only selected game. */
  const one = count === 1 ? (selection.all ? rows.row(0) : [...selection.games.values()][0]) : undefined;
  useLayoutEffect(() => {
    list.current?.scrollTo({ top: 0 });
    setCursor(null);
    anchor.current = 0;
  }, [rows.shown]);
  const wide = width >= 250;

  const soon = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(soon.current), []);
  const open = (index: number, newBoard = false, wait = 0) => {
    const game = rows.row(index);
    clearTimeout(soon.current);
    if (game) soon.current = setTimeout(() => void openGame(game.source, game.id, { newBoard }), wait);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const command = e.metaKey || e.ctrlKey;
    const page = Math.max(1, Math.floor((virtual.scrollRect?.height ?? 0) / ROW) - 1);
    const at = cursor ?? -1;
    const to = ({ ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + page, PageUp: at - page, Home: 0, End: total - 1 } as Record<string, number>)[e.key];
    if (to !== undefined && total && !command && !e.altKey) {
      const index = Math.max(0, Math.min(total - 1, to));
      if (e.shiftKey) {
        if (cursor === null) anchor.current = index;
        void extend(index, true);
      } else anchor.current = index;
      setCursor(index);
      virtual.scrollToIndex(index);
      // Whoever selects does not want to open every game on the way.
      if (!e.shiftKey) open(index, false, PAUSE);
    } else if (e.key === "Enter" && cursor !== null) open(cursor, command);
    else if (e.key === " " && cursor !== null) toggleRow(cursor);
    else if (e.key === "a" && command) setSelection(ALL);
    else if (e.key === "c" && command && (count || cursor !== null)) actions.copyGames();
    else if (e.key === "Escape" && count) setSelection(NONE);
    else if ((e.key === "Delete" || e.key === "Backspace") && actions.mine && count) actions.remove();
    else if (e.key === "e" && !command && !e.altKey && cursor !== null && editGame(rows.row(cursor))) clearTimeout(soon.current);
    else return;
    // The board listens to Home and End as well.
    e.preventDefault();
    e.stopPropagation();
  };

  const failed = rows.error && !total ? rows.error : null;
  const empty = rows.shown !== undefined && !total;
  return (
    <>
      {failed ? (
        <Message action={{ label: t("common.retry"), run: rows.retry }}>{t("common.failed", { reason: failed.message })}</Message>
      ) : empty && onClear ? (
        <Message action={{ label: t("games.clearFilter"), run: onClear }}>{t("games.noMatch")}</Message>
      ) : empty ? (
        <Message action={{ label: t("games.import"), run: () => openDialog({ type: "import" }) }}>{t("games.empty")}</Message>
      ) : (
        <>
          {total > 0 && (
            <div className="flex h-7.5 shrink-0 items-center gap-2 border-b border-border/70 pr-2.5 pl-1.5">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-muted-foreground">
                <Checkbox
                  aria-label={t("games.selectAll", { count: total })}
                  checked={count > 0 && count === total}
                  ref={(box) => {
                    if (box) box.indeterminate = count > 0 && count < total;
                  }}
                  onChange={() => setSelection(count ? NONE : ALL)}
                />
                <span className="truncate">{t("games.selectAll", { count: total })}</span>
              </label>
              <Tool label={t("games.exportAll", { count: total })} className="size-6" disabled={!!actions.busy} onClick={actions.exportAll}>
                <Download />
              </Tool>
            </div>
          )}
          <div
            ref={attach}
            role="listbox"
            tabIndex={0}
            aria-multiselectable="true"
            aria-label={t("games.filesOf", { name })}
            aria-busy={rows.loading}
            aria-activedescendant={cursor === null ? undefined : `${listId}-${cursor}`}
            onKeyDown={onKeyDown}
            className="group/files relative min-h-24 flex-1 overflow-x-hidden overflow-y-auto outline-none"
          >
            <div aria-hidden="true" style={{ height: virtual.getTotalSize() }} />
            {items.map(({ index, start }) => {
              const game = rows.row(index);
              const selected = !!game && isSelected(selection, game);
              const current = !!game && origin?.id === game.id && origin.source === game.source;
              return (
                <div
                  key={index}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={selected}
                  aria-current={current || undefined}
                  title={game && t("games.openHint", { white: game.white || "?", black: game.black || "?", event: game.event, number: active })}
                  style={{ height: ROW, transform: `translateY(${start}px)` }}
                  className={cn(
                    "group/row absolute inset-x-0 top-0 flex cursor-pointer items-center gap-2 pr-3 pl-1.5 select-none hover:bg-muted",
                    selected && "bg-selected/60 hover:bg-selected",
                    current && "bg-selected font-semibold hover:bg-selected",
                    index === cursor && "group-focus-visible/files:outline-2 group-focus-visible/files:-outline-offset-2 group-focus-visible/files:outline-ring",
                  )}
                  draggable={!!game}
                  onDragStart={(e) => game && startDrag(e, selected ? batch : { ...batch, selection: mark(NONE, [game], true) })}
                  onDragEnd={endDrag}
                  onClick={(e) => {
                    setCursor(index);
                    if (e.shiftKey) return void extend(index, true);
                    anchor.current = index;
                    open(index, e.metaKey || e.ctrlKey);
                  }}
                >
                  {game && (
                    // The row itself says whether it is selected, and the space bar changes it.
                    <Checkbox
                      aria-hidden="true"
                      tabIndex={-1}
                      className={cn(QUIET, "shrink-0 group-hover/row:opacity-100", index === cursor && "group-focus-visible/files:opacity-100", count > 0 && "opacity-100")}
                      checked={selected}
                      onChange={() => {}}
                      onClick={(e) => {
                        e.stopPropagation();
                        tick(index, e.shiftKey);
                        setCursor(index);
                      }}
                    />
                  )}
                  {game && <EditButton game={game} className={wide ? "w-[102px]" : "w-9"} />}
                  {game ? <Line game={game} opponents={opponents} sort={query.sort} wide={wide} /> : <span className="h-2 w-2/3 rounded-full bg-border/70" />}
                </div>
              );
            })}
          </div>
          {count > 0 && <SelectionBar narrow batch={batch} actions={actions} one={one} folder={query.filter.collection} onClear={() => setSelection(NONE)} />}
        </>
      )}
    </>
  );
}

function Line({ game, opponents, sort, wide }: { game: ListedGame; opponents: boolean; sort: Sort; wide: boolean }) {
  const { date } = useI18n();
  const sided = sidedView(game);
  const against = opponents ? sided : null;
  const elo = against ? (sort === "ownElo" ? against.ownElo : against.opponentElo) : sort === "blackElo" ? game.blackElo : sort === "whiteElo" ? game.whiteElo : null;
  return (
    <>
      <ResultMark game={game} />
      {sided && <SideMark side={sided.side} />}
      {against ? <span className="min-w-0 flex-1 truncate">{against.opponent || "?"}</span> : <Names white={game.white} black={game.black} />}
      {elo !== null && <span className="w-9 shrink-0 text-right font-normal text-muted-foreground">{elo}</span>}
      {wide && <span className="w-[86px] shrink-0 text-right font-normal whitespace-nowrap text-muted-foreground">{date(game.date)}</span>}
    </>
  );
}

/**
 * The names as in the PGN where they fit, otherwise the surnames. Only the first line is visible: full names that are too
 * wide wrap into the second one and leave the first to the surnames, which have no width beside them.
 */
function Names({ white, black }: { white: string; black: string }) {
  return (
    <span className="flex h-[1lh] min-w-0 flex-1 flex-wrap overflow-hidden">
      <span aria-hidden="true" className="min-w-0 flex-[1_1_0px] truncate">
        {surname(white)} – {surname(black)}
      </span>
      <span className="grow-[9999] whitespace-nowrap">
        {white || "?"} – {black || "?"}
      </span>
    </span>
  );
}
