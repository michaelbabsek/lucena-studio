import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, Search, SlidersHorizontal, X } from "lucide-react";
import { type RefObject, useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import type { Source } from "@/lib/api";
import type { Remote } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/ui/button";
import { Input, Select } from "@/ui/field";
import { type EventSummary, kinds } from "./events-data";
import { type EventFilter, type EventSort, type Period, dateRange, filterEvents, periods, sortEvents } from "./events-logic";
import { useGames, useWidth } from "./events-parts";
import { Footer, Message } from "./shared";

export interface ListOptions extends EventFilter {
  sort: EventSort;
  descending: boolean;
}

interface Props {
  events: Remote<EventSummary[]>;
  sources: Source[];
  source: string;
  onSource: (source: string) => void;
  options: ListOptions;
  onOptions: (change: Partial<ListOptions>) => void;
  onOpen: (key: string) => void;
  /** Kept by the window, so that the list is where it was after looking at a tournament. */
  scroll: RefObject<number>;
}

const ELO_STEPS = [2100, 2200, 2300, 2400, 2500, 2600, 2700];
const SORTS: EventSort[] = ["date", "elo", "games", "players", "name"];
const COLUMNS: { id: EventSort | "top"; className: string }[] = [
  { id: "name", className: "" },
  { id: "date", className: "justify-end" },
  { id: "games", className: "justify-end" },
  { id: "players", className: "justify-end" },
  { id: "elo", className: "justify-end" },
  { id: "top", className: "" },
];
const NONE: Partial<ListOptions> = { text: "", minElo: 0, kind: "", period: "" };

export function EventList({ events, sources, source, onSource, options, onOptions, onOpen, scroll }: Props) {
  const { t } = useI18n();
  const games = useGames();
  const [ref, width] = useWidth();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const wide = width >= 760;
  const all = events.data;
  const text = useDeferredValue(options.text);
  const { kind, minElo, period, sort, descending } = options;
  const inPeriods = useMemo(() => filterEvents(all ?? [], { text, kind, minElo, period: "" }), [all, text, kind, minElo]);
  const bars = useMemo(() => {
    // The bars stay in place while filtering: their dates come from all tournaments, their heights from the matches.
    return periods(all ?? []).map(({ id }) => ({ id, count: inPeriods.filter((e) => e.to.startsWith(id)).length }));
  }, [all, inPeriods]);
  const shown = useMemo(
    () => sortEvents(period ? inPeriods.filter((e) => e.to.startsWith(period)) : inPeriods, sort, descending),
    [inPeriods, period, sort, descending],
  );
  const active = Number(Boolean(kind)) + Number(minElo > 0);
  const sortBy = (id: EventSort) => onOptions(sort === id ? { descending: !descending } : { sort: id, descending: id !== "name" });

  const filters = (
    <>
      <Select className="min-w-0 flex-1 @md:flex-none" aria-label={t("events.minElo")} value={minElo} onChange={(e) => onOptions({ minElo: Number(e.target.value) })}>
        <option value={0}>{t("events.anyElo")}</option>
        {ELO_STEPS.map((elo) => (
          <option key={elo} value={elo}>
            {t("events.fromElo", { elo: String(elo) })}
          </option>
        ))}
      </Select>
      <Select
        className="min-w-0 flex-1 @md:flex-none"
        aria-label={t("events.kind")}
        value={kind}
        onChange={(e) => onOptions({ kind: e.target.value as EventFilter["kind"] })}
      >
        <option value="">{t("events.kind.any")}</option>
        {kinds
          .filter((k) => all?.some((e) => e.kind === k))
          .map((k) => (
            <option key={k} value={k}>
              {t(`events.kind.${k}`)}
            </option>
          ))}
        {all?.some((e) => e.engines) && <option value="engines">{t("events.kind.engines")}</option>}
      </Select>
    </>
  );

  return (
    <div ref={ref} className="flex min-h-0 flex-1 flex-col">
      <div className="grid shrink-0 grid-cols-[minmax(0,1fr)] gap-2 border-b border-border px-2.5 py-2">
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden="true" className="absolute top-2 left-2.5 size-4 text-muted-foreground" />
            <Input
              className="px-8"
              placeholder={t("events.search")}
              aria-label={t("events.search")}
              value={options.text}
              onChange={(e) => onOptions({ text: e.target.value })}
              onKeyDown={(e) => e.key === "Escape" && onOptions({ text: "" })}
            />
            {options.text && (
              <Button variant="ghost" size="icon" className="absolute top-0.5 right-0.5" aria-label={t("events.clearSearch")} onClick={() => onOptions({ text: "" })}>
                <X />
              </Button>
            )}
          </div>
          {width >= 620 ? (
            filters
          ) : (
            <Button size="icon" className="relative size-8" aria-pressed={filtersOpen} aria-label={t("events.filters")} title={t("events.filters")} onClick={() => setFiltersOpen(!filtersOpen)}>
              <SlidersHorizontal />
              {active > 0 && <span className="absolute -top-1 -right-1 grid size-4 place-items-center rounded-full bg-tag text-[10px] font-bold text-tag-foreground">{active}</span>}
            </Button>
          )}
          {width >= 620 && <SourceSelect {...{ sources, source, onSource }} />}
        </div>
        {width < 620 && filtersOpen && <div className="flex flex-wrap gap-2">{filters}</div>}
        {width < 620 && (
          <div className="flex gap-2">
            <SourceSelect {...{ sources, source, onSource }} />
            {!wide && <SortSelect sort={sort} onSort={(id) => onOptions({ sort: id, descending: id !== "name" })} />}
          </div>
        )}
        {bars.length > 0 && <Timeline bars={bars} selected={period} onSelect={(id) => onOptions({ period: id })} wide={wide} />}
      </div>

      {wide && shown.length > 0 && (
        <div role="row" className={cn(GRID, "shrink-0 border-b border-border px-3 py-1.5")}>
          {COLUMNS.map(({ id, className }) =>
            id === "top" ? (
              <span key={id} role="columnheader" className="heading pl-3">
                {t("events.column.top")}
              </span>
            ) : (
              <span key={id} role="columnheader" aria-sort={sort === id ? (descending ? "descending" : "ascending") : "none"} className={cn("flex", className)}>
                <button
                  type="button"
                  className={cn("heading flex cursor-pointer items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", sort === id && "text-foreground")}
                  onClick={() => sortBy(id)}
                >
                  {t(`events.column.${id}`)}
                  {sort === id && (descending ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
                </button>
              </span>
            ),
          )}
        </div>
      )}

      {events.error ? (
        <Message action={{ label: t("common.retry"), run: events.reload }}>{t("common.failed", { reason: events.error.message })}</Message>
      ) : !all ? (
        <Message>{t("common.loading")}</Message>
      ) : !all.length ? (
        <Message>{t("events.empty")}</Message>
      ) : !shown.length ? (
        <Message action={{ label: t("events.reset"), run: () => onOptions(NONE) }}>{t("events.none")}</Message>
      ) : (
        <Rows key={wide ? "wide" : "narrow"} events={shown} wide={wide} years={bars[0]?.id.length === 4} onOpen={onOpen} scroll={scroll} />
      )}

      {all && all.length > 0 && (
        <Footer>
          <span className="truncate">{all.length === 1 && shown.length === 1 ? t("events.count.one") : shown.length === all.length ? t("events.count", { count: all.length }) : t("events.countOf", { count: shown.length, total: all.length })}</span>
          <span className={cn("ml-auto whitespace-nowrap", width < 260 && "hidden")}>{games(shown.reduce((n, e) => n + e.games, 0))}</span>
        </Footer>
      )}
    </div>
  );
}

const GRID = "grid grid-cols-[minmax(180px,1.7fr)_164px_60px_64px_62px_minmax(160px,1fr)] items-center gap-x-3";

function SourceSelect({ sources, source, onSource }: Pick<Props, "sources" | "source" | "onSource">) {
  const { t } = useI18n();
  return (
    <Select className="min-w-0 flex-1 @2xl:flex-none" aria-label={t("events.source")} value={source} onChange={(e) => onSource(e.target.value)}>
      {sources.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
      <option value="mine">{t("events.mine")}</option>
    </Select>
  );
}

function SortSelect({ sort, onSort }: { sort: EventSort; onSort: (sort: EventSort) => void }) {
  const { t } = useI18n();
  return (
    <Select className="min-w-0 flex-1" aria-label={t("events.sort")} value={sort} onChange={(e) => onSort(e.target.value as EventSort)}>
      {SORTS.map((id) => (
        <option key={id} value={id}>
          {t(`events.sort.${id}`)}
        </option>
      ))}
    </Select>
  );
}

function Rows({ events, wide, years, onOpen, scroll }: { events: EventSummary[]; wide: boolean; years: boolean } & Pick<Props, "onOpen" | "scroll">) {
  const { t, num, language, date } = useI18n();
  const games = useGames();
  const box = useRef<HTMLDivElement>(null);
  const list = useVirtualizer({ count: events.length, getScrollElement: () => box.current, estimateSize: () => (wide ? 31 : 58), overscan: 12, initialOffset: scroll.current });
  const first = useRef(events);
  useLayoutEffect(() => {
    if (first.current === events) return;
    first.current = events;
    list.scrollToOffset(0);
  }, [events, list]);
  return (
    <div ref={box} className="min-h-0 flex-1 overflow-auto" onScroll={(e) => (scroll.current = e.currentTarget.scrollTop)}>
      <div className="relative" style={{ height: list.getTotalSize() }}>
        {list.getVirtualItems().map((item) => {
          const e = events[item.index];
          if (!e) return null;
          const names = e.top.map((p) => p.name.split(",")[0]).join(", ");
          return (
            <button
              key={e.key}
              type="button"
              title={e.name}
              onClick={() => onOpen(e.key)}
              style={{ height: item.size, transform: `translateY(${item.start}px)` }}
              className={cn(
                "absolute inset-x-0 top-0 cursor-pointer border-b border-border/60 px-3 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                wide ? GRID : "grid grid-cols-[minmax(0,1fr)] content-center",
              )}
            >
              {wide ? (
                <>
                  <span className="truncate">
                    <span className="font-semibold">{e.name}</span>
                    {e.games > 1 && <span className="ml-2 text-[12px] text-muted-foreground">{t(`events.kind.${e.kind}`)}</span>}
                  </span>
                  <span className="text-right whitespace-nowrap text-muted-foreground">{dateRange(e.from, e.to, { language, date }, !years)}</span>
                  <span className="text-right">{num(e.games)}</span>
                  <span className="text-right">{num(e.players)}</span>
                  <span className="text-right font-semibold">{e.averageElo ?? "–"}</span>
                  <span className="truncate pl-3 text-muted-foreground">{names}</span>
                </>
              ) : (
                <>
                  <span className="flex gap-2">
                    <span className="min-w-0 flex-1 truncate font-semibold">{e.name}</span>
                    <span className="font-semibold">{e.averageElo ?? "–"}</span>
                  </span>
                  <span className="flex gap-2 text-[12px] leading-4 text-muted-foreground">
                    <span className="min-w-0 flex-1 truncate">{dateRange(e.from, e.to, { language, date }, !years)}</span>
                    <span className="whitespace-nowrap">{games(e.games)}</span>
                  </span>
                  <span className="truncate text-[12px] leading-4 text-muted-foreground">{names}</span>
                </>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Timeline({ bars, selected, onSelect, wide }: { bars: Period[]; selected: string; onSelect: (id: string) => void; wide: boolean }) {
  const { t, language } = useI18n();
  const highest = Math.max(1, ...bars.map((b) => b.count));
  const label = (id: string, long: boolean) => {
    const [year, month] = id.split("-").map(Number);
    if (!month || !year) return long || wide ? id : `’${id.slice(2)}`;
    return new Date(year, month - 1).toLocaleDateString(language, long ? { month: "long", year: "numeric" } : { month: wide ? "short" : "narrow" });
  };
  return (
    <div className="flex h-11 items-stretch gap-[3px]">
      {bars.map(({ id, count }) => {
        const title = t(count === 1 ? "events.period.one" : "events.period", { period: label(id, true), count });
        return (
          <button
            key={id}
            type="button"
            title={title}
            aria-label={title}
            aria-pressed={selected === id}
            onClick={() => onSelect(selected === id ? "" : id)}
            className="group flex min-w-0 flex-1 cursor-pointer flex-col justify-end rounded-[4px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span
              className={cn(
                "w-full rounded-t-[3px] transition-[height,background-color] duration-200",
                selected === id ? "bg-primary" : selected ? "bg-muted-foreground/25 group-hover:bg-muted-foreground/50" : "bg-muted-foreground/45 group-hover:bg-muted-foreground/70",
              )}
              style={{ height: count ? Math.max(2, (count / highest) * 28) : 1 }}
            />
            <span className={cn("overflow-hidden border-t border-border text-center text-[10px] leading-[14px] text-muted-foreground", selected === id && "font-bold text-foreground")}>
              {label(id, false)}
            </span>
          </button>
        );
      })}
    </div>
  );
}
