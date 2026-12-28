import { ChevronDown, ChevronUp } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import type { Explorer } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { San } from "@/ui/san";
import { MASTERS, MINE } from "./explorer-data";
import { type Pair, type Row, type Turn, compare, fold, gamesOf, larger, percentages, rowsOf, score, sortRows, sum } from "./explorer-stats";

export interface Sorting {
  column: string;
  descending: boolean;
}

export interface TableProps {
  turn: Turn;
  /** "9." or "9…" */
  number: string;
  /** Next move of the game on the board. */
  next: string | undefined;
  sorting: Sorting | undefined;
  sort: (sorting: Sorting) => void;
  expanded: boolean;
  expand: (all: boolean) => void;
  play: (uci: string) => void;
  /** Shows a move on the board while the pointer or the focus is on it. */
  point: (uci: string | null) => void;
}

const COLOURS: Record<string, string> = { [MINE]: "var(--primary)", [MASTERS]: "var(--data-masters)", broadcasts: "var(--data-masters)", lichess: "var(--data-lichess)" };
const colourOf = (source: string) => COLOURS[source] ?? "var(--muted-foreground)";

/** The first database is a filled dot, the second a ring: they stay apart without colour. */
export function Dot({ source, second, className, style }: { source: string; second?: boolean; className?: string; style?: React.CSSProperties }) {
  const colour = colourOf(source);
  return <span aria-hidden="true" className={cn("inline-block size-2.5 shrink-0 rounded-full border-2", className)} style={{ borderColor: colour, background: second ? "var(--card)" : colour, ...style }} />;
}

const SEGMENTS = ["bg-(--win) text-ink", "bg-(--draw) text-ink", "bg-(--loss) text-paper"];

export function ResultBar(results: { white: number; draws: number; black: number }) {
  const { t, num } = useI18n();
  if (!gamesOf(results)) return null;
  const parts = percentages(results);
  const { white, draws, black } = results;
  return (
    <div
      role="img"
      aria-label={t("explorer.barLabel", { white: parts[0], draws: parts[1], black: parts[2] })}
      title={t("explorer.barTitle", { white: num(white), draws: num(draws), black: num(black) })}
      className="flex h-3.5 w-full overflow-hidden rounded-[3px] border border-border text-[10.5px] leading-3 font-semibold"
    >
      {parts.map((p, i) => (
        <span key={i} className={cn("overflow-hidden text-center", SEGMENTS[i])} style={{ width: `${p}%` }}>
          {p >= 15 && p}
        </span>
      ))}
    </div>
  );
}

const cell = "px-1.5 first:pl-2.5 last:pr-2.5";
const number = "text-right whitespace-nowrap";

function Head({ column, label, title, className, sorting, sort, ascending }: Pick<TableProps, "sorting" | "sort"> & { column: string; label: ReactNode; title?: string; className?: string; ascending?: boolean }) {
  const active = sorting?.column === column;
  const Arrow = sorting?.descending ? ChevronDown : ChevronUp;
  return (
    <th scope="col" aria-sort={active ? (sorting.descending ? "descending" : "ascending") : undefined} className={cn(cell, "h-6 font-normal", className)}>
      <button
        type="button"
        title={title}
        className={cn("heading relative cursor-pointer rounded-sm whitespace-nowrap outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", active && "text-foreground")}
        onClick={() => sort({ column, descending: active ? !sorting.descending : !ascending })}
      >
        {label}
        {active && <Arrow aria-hidden="true" className="absolute top-0.5 left-full size-2.5" />}
      </button>
    </th>
  );
}

function arrows(e: KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step) return;
  const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-move]")];
  const at = buttons.findIndex((b) => b === e.target);
  if (at < 0) return;
  // Also at the first and last move: the board would jump to the start or the end of the game.
  e.preventDefault();
  e.stopPropagation();
  buttons[at + step]?.focus();
}

function MoveRow({ table, uci, san, mark, children }: { table: TableProps; uci: string; san: string; mark?: ReactNode; children: ReactNode }) {
  const { t } = useI18n();
  const next = table.next === uci;
  return (
    <tr
      className={cn("h-6 cursor-pointer hover:bg-muted [&>*]:border-t [&>*]:border-border first:[&>*]:border-t-0 has-focus-visible:bg-muted", next && "bg-selected hover:bg-selected")}
      onMouseEnter={() => table.point(uci)}
      onMouseLeave={() => table.point(null)}
      onClick={() => table.play(uci)}
    >
      <th scope="row" className={cn(cell, "text-left font-normal whitespace-nowrap")}>
        <button
          type="button"
          data-move={uci}
          title={next ? t("explorer.nextMove") : undefined}
          className="cursor-pointer rounded-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onFocus={(e) => e.currentTarget.matches(":focus-visible") && table.point(uci)}
          onBlur={() => table.point(null)}
          onClick={(e) => {
            e.stopPropagation();
            table.play(uci);
          }}
        >
          {table.number}
          <San san={san} />
        </button>
        {mark}
      </th>
      {children}
    </tr>
  );
}

/** Line for the folded rare moves, or the way back to the short list. */
function Fold({ table, count, span, children }: { table: TableProps; count: number; span: number; children?: ReactNode }) {
  const { t } = useI18n();
  return (
    <tr className="h-6 text-muted-foreground [&>*]:border-t [&>*]:border-border">
      <td className={cell} colSpan={table.expanded ? span : 1}>
        <button type="button" className="cursor-pointer rounded-sm whitespace-nowrap underline decoration-border underline-offset-3 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" onClick={() => table.expand(!table.expanded)}>
          {table.expanded ? t("explorer.fewer") : t("explorer.others", { count })}
        </button>
      </td>
      {!table.expanded && children}
    </tr>
  );
}

const header = "sticky top-0 z-10 bg-card shadow-[0_1px_0_var(--border)]";
const footer = "sticky bottom-0 z-10 bg-muted font-semibold shadow-[0_-1px_0_var(--border)]";

function useShare() {
  const { language, percent } = useI18n();
  return (part: number, total: number) => {
    const p = percent(part, total);
    const text = ((p === 0 && part ? 1 : p) / 100).toLocaleString(language, { style: "percent" });
    return p === 0 && part ? `<${text}` : text;
  };
}

export function MoveTable({ data, mine, ...table }: TableProps & { data: Explorer; mine: Map<string, number> | undefined }) {
  const { t, num, compact } = useI18n();
  const share = useShare();
  const values: Record<string, (r: Row) => number | string | null> = {
    move: (r) => r.san,
    games: (r) => r.games,
    result: (r) => score(r, table.turn),
    elo: (r) => r.averageElo,
  };
  const { sorting } = table;
  const all = sortRows(rowsOf(data), values[sorting?.column ?? ""] ?? ((r) => r.games), sorting?.descending ?? true);
  const { main, rest } = fold(all, (r) => r.share);
  const cells = (r: { games: number; white: number; draws: number; black: number; averageElo: number | null }) => (
    <>
      <td className={cn(cell, number)}>
        <span className="hidden @md:inline">{num(r.games)}</span>
        <span className="@md:hidden">{r.games < 10_000 ? num(r.games) : compact(r.games)}</span>
      </td>
      <td className={cn(cell, number)}>{share(r.games, data.total)}</td>
      <td className={cn(cell, "w-1/2")}>
        <ResultBar {...r} />
      </td>
      <td className={cn(cell, number, "hidden @sm:table-cell")}>{r.averageElo ?? "–"}</td>
    </>
  );
  const others = sum(rest);
  const total = sum(all);
  return (
    <table className="w-full border-separate border-spacing-0 @3xl:[&_:is(td,th)]:px-3">
      <thead className={header}>
        <tr>
          <Head {...table} column="move" label={t("explorer.move")} className="text-left" ascending />
          <Head {...table} column="games" label={t("common.games")} className="text-right" />
          <th scope="col" className={cn(cell, "heading h-6 text-right")}>{t("explorer.share")}</th>
          <Head {...table} column="result" label={<><span className="@md:hidden">{t("explorer.resultsShort")}</span><span className="hidden @md:inline">{t("explorer.results")}</span></>} title={t(`explorer.sortScore.${table.turn}`)} className="text-left" />
          <Head {...table} column="elo" label={t("explorer.elo")} className="hidden text-right @sm:table-cell" />
        </tr>
      </thead>
      <tbody onKeyDown={arrows}>
        {(table.expanded ? all : main).map((r) => {
          const own = mine?.get(r.uci);
          return (
            <MoveRow
              key={r.uci}
              table={table}
              uci={r.uci}
              san={r.san}
              mark={
                own && (
                  <span className="ml-1.5 rounded-[4px] bg-selected px-1 text-[10.5px] leading-4 font-semibold" title={t("explorer.playedByMe", { count: own })}>
                    <span aria-hidden="true">{num(own)}×</span>
                    <span className="sr-only">{t("explorer.playedByMe", { count: own })}</span>
                  </span>
                )
              }
            >
              {cells(r)}
            </MoveRow>
          );
        })}
        {rest.length > 0 && (
          <Fold table={table} count={rest.length} span={5}>
            {cells({ ...others, games: gamesOf(others) })}
          </Fold>
        )}
      </tbody>
      <tfoot className={footer}>
        <tr className="h-6">
          <th scope="row" className={cn(cell, "text-left font-semibold")}>{t("explorer.total")}</th>
          {cells({ ...total, games: data.total })}
        </tr>
      </tfoot>
    </table>
  );
}

function useSigned() {
  const { language } = useI18n();
  return (difference: number) => Math.round(difference * 100).toLocaleString(language, { signDisplay: "exceptZero" }).replace("-", "−");
}

/** Both shares on one scale: the longer the line, the larger the difference. */
function Range({ pair, a, b, scale }: { pair: Pair; a: string; b: string; scale: number }) {
  const [x, y] = [pair.a, pair.b].map((r) => ((r?.share ?? 0) / scale) * 100) as [number, number];
  return (
    <div aria-hidden="true" className="relative mx-1.5 h-3.5">
      <span className="absolute inset-x-0 top-1/2 h-px bg-border" />
      <span className={cn("absolute top-1/2 -translate-y-1/2", pair.shareStands ? "h-1 bg-foreground/70" : "h-0.5 bg-muted-foreground/40")} style={{ left: `${Math.min(x, y)}%`, width: `${Math.abs(x - y)}%` }} />
      <Dot source={b} second className="absolute top-1/2 -translate-1/2" style={{ left: `${y}%` }} />
      <Dot source={a} className="absolute top-1/2 -translate-1/2" style={{ left: `${x}%` }} />
    </div>
  );
}

export function CompareTable({ a, b, names, sources, ...table }: TableProps & { a: Explorer; b: Explorer; names: [string, string]; sources: [string, string] }) {
  const { t, num, compact } = useI18n();
  const share = useShare();
  const signed = useSigned();
  const values: Record<string, (p: Pair) => number | string | null> = {
    move: (p) => p.san,
    a: (p) => p.a?.share ?? 0,
    b: (p) => p.b?.share ?? 0,
    resultA: (p) => (p.a ? score(p.a, table.turn) : null),
    resultB: (p) => (p.b ? score(p.b, table.turn) : null),
    difference: (p) => Math.abs(p.share),
    points: (p) => (p.points === null ? null : Math.abs(p.points)),
  };
  const { sorting } = table;
  const pairs = sortRows(compare(a, b, table.turn), values[sorting?.column ?? ""] ?? larger, sorting?.descending ?? true);
  const { main, rest } = fold(pairs, larger);
  const scale = Math.max(...pairs.map(larger), 0.01);
  const sides = [
    { data: a, id: "a", result: "resultA" },
    { data: b, id: "b", result: "resultB" },
  ] as const;
  const wide = "hidden @lg:table-cell";
  const widest = "hidden @2xl:table-cell";
  const caption = (i: number) => {
    const total = sides[i]!.data.total;
    return (
      <>
        <Dot source={sources[i]!} second={i === 1} />
        <span className="order-2 font-normal text-muted-foreground" title={`${names[i]}: ${t("common.total", { count: total })}`}>
          {total < 10_000 ? num(total) : compact(total)}
        </span>
      </>
    );
  };
  const totals = sides.map(({ data }) => sum(data.moves));
  return (
    <table className="w-full border-separate border-spacing-0 @4xl:[&_:is(td,th)]:px-3">
      <thead className={header}>
        <tr>
          <td className={cell} />
          {sides.map(({ id }, i) => [
            <th key={id} scope="col" className={cn(cell, "h-7 @lg:hidden")}>
              <span className="flex items-center justify-end gap-1.5">{caption(i)}</span>
            </th>,
            <th key={`${id}Wide`} scope="colgroup" colSpan={2} className={cn(cell, "h-7 w-[27%] max-w-0", wide)}>
              <span className="flex items-center gap-1.5">
                {caption(i)}
                <span className="order-1 truncate font-semibold">{names[i]}</span>
              </span>
            </th>,
          ])}
          <td className={cn(cell, widest)} />
          <td className="@lg:hidden" />
          <th scope="colgroup" colSpan={2} className={cn(cell, "text-right font-semibold", wide)}>
            {t("explorer.difference")}
          </th>
        </tr>
        <tr>
          <Head {...table} column="move" label={t("explorer.move")} className="text-left" ascending />
          {sides.map(({ id, result }) => [
            <Head key={id} {...table} column={id} label={t("explorer.share")} className="text-right" />,
            <Head key={result} {...table} column={result} label={t("explorer.resultsShort")} title={t(`explorer.sortScore.${table.turn}`)} className={cn("text-left", wide)} />,
          ])}
          <td className={cn(cell, widest, "w-1/5")} />
          <Head {...table} column="difference" label={<><span className="@sm:hidden">+/−</span><span className="hidden @sm:inline">{t("explorer.share")}</span></>} title={t("explorer.differenceTitle")} className="text-right" />
          <Head {...table} column="points" label={t("explorer.points")} title={t(`explorer.pointsTitle.${table.turn}`)} className={cn("text-right", wide)} />
        </tr>
      </thead>
      <tbody onKeyDown={arrows}>
        {(table.expanded ? pairs : main).map((p) => (
          <MoveRow key={p.uci} table={table} uci={p.uci} san={p.san}>
            {[p.a, p.b].map((r, i) => [
              <td key={`share${i}`} className={cn(cell, number, !r && "text-muted-foreground")} title={t("common.total", { count: r?.games ?? 0 })}>
                {r ? share(r.games, sides[i]!.data.total) : "–"}
              </td>,
              <td key={`bar${i}`} className={cn(cell, wide)}>{r && <ResultBar {...r} />}</td>,
            ])}
            <td className={cn(cell, widest)}>
              <Range pair={p} a={sources[0]} b={sources[1]} scale={scale} />
            </td>
            <Difference stands={p.shareStands} text={signed(p.share)} />
            <Difference stands={p.pointsStand} text={p.points === null ? "–" : signed(p.points)} className={wide} />
          </MoveRow>
        ))}
        {rest.length > 0 && (
          <Fold table={table} count={rest.length} span={8}>
            {sides.map(({ id, data }) => {
              const part = sum(rest.flatMap((p) => p[id] ?? []));
              return [
                <td key={id} className={cn(cell, number)}>{gamesOf(part) ? share(gamesOf(part), data.total) : "–"}</td>,
                <td key={`bar${id}`} className={cn(cell, wide)}><ResultBar {...part} /></td>,
              ];
            })}
            <td className={widest} />
            <td />
            <td className={wide} />
          </Fold>
        )}
      </tbody>
      <tfoot className={footer}>
        <tr className="h-6">
          <th scope="row" className={cn(cell, "text-left font-semibold")}>{t("explorer.total")}</th>
          {sides.map(({ id, data }, i) => [
            <td key={id} className={cn(cell, number)}>{data.total ? share(1, 1) : "–"}</td>,
            <td key={`bar${id}`} className={cn(cell, wide)}><ResultBar {...totals[i]!} /></td>,
          ])}
          <td className={widest} />
          <td />
          <td className={cn(cell, number, wide)}>{a.total && b.total ? signed(score(totals[0]!, table.turn) - score(totals[1]!, table.turn)) : ""}</td>
        </tr>
      </tfoot>
    </table>
  );
}

function Difference({ stands, text, className }: { stands: boolean; text: string; className?: string }) {
  const { t } = useI18n();
  return (
    <td className={cn(cell, number, className)} title={stands ? t("explorer.stands") : undefined}>
      <span className={cn("inline-block min-w-8 rounded-[4px] px-1 leading-4", stands ? "bg-tag font-bold text-tag-foreground" : "text-muted-foreground")}>{text}</span>
    </td>
  );
}
