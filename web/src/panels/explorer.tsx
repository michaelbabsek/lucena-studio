import { ArrowLeftRight, Columns2, ListFilter, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { useCollections, useSources } from "@/lib/data";
import { START_FEN, boardInfo, nodeAt, nodesAlong } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { boards, useBoard } from "@/lib/state";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Select } from "@/ui/field";
import { San } from "@/ui/san";
import { MASTERS, MINE, type Options, filterOf, live, useEnd, useOpening, useStatistics, withFilter } from "./explorer-data";
import { Problem, State } from "./explorer-empty";
import { FilterRow } from "./explorer-filter";
import { Examples } from "./explorer-games";
import { compare, gamesOf, standout } from "./explorer-stats";
import { CompareTable, Dot, MoveTable, type TableProps } from "./explorer-table";
import { BoardSelect, Panel, Toolbar } from "./shared";
import type { PanelProps } from "./types";

const moveNumber = (fen: string) => {
  const [, turn, , , , number] = fen.split(" ");
  return `${number}${turn === "w" ? "." : "…"}`;
};

interface Named {
  id: string;
  name: string;
}

export default function ExplorerPanel({ id, params, update }: PanelProps) {
  const { t, num, language } = useI18n();
  const board = params.board ?? 1;
  const { tree, path } = useBoard(board);
  const nodes = useMemo(() => nodesAlong(tree, path), [tree, path]);
  const fens = useMemo(() => [tree.start, ...nodes.map((n) => n.fen)], [tree.start, nodes]);
  const fen = fens.at(-1) ?? tree.start;
  const turn = fen.split(" ")[1] === "b" ? "black" : "white";
  const options = params.options ?? {};
  const set = (change: Options) => update({ options: { ...options, ...change } });

  const local = useSources().data;
  const allowed = live.use((s) => s.allowed);
  const sources: Named[] = [{ id: MINE, name: t("explorer.mine") }, ...(local ?? []), { id: MASTERS, name: t("explorer.masters") }];
  // Until another one is chosen: the user's games if there are any.
  const hasOwn = useCollections().data?.some((c) => !c.sample && c.games > 0);
  const known = (source: unknown) => !local || sources.some((s) => s.id === source);
  const source = params.source && known(params.source) ? params.source : ((hasOwn ? MINE : local?.[0]?.id) ?? MINE);
  const second = typeof options.compare === "string" && options.compare !== source && known(options.compare) ? options.compare : undefined;
  const shown = second ? [source, second] : [source];
  const nameOf = (source: string) => sources.find((s) => s.id === source)?.name ?? source;

  /** More databases than this do not fit side by side. */
  const tabs = sources.length <= 5;

  const waiting = shown.includes(MASTERS) && !allowed;
  // Until the list is there, nobody knows whether the wanted database exists.
  const wanted = !local ? [MINE] : [...new Set([MINE, ...local.map((s) => s.id), ...shown])].filter((s) => s !== MASTERS || (allowed && shown.includes(MASTERS)));
  const statistics = useStatistics(wanted, fen, options);
  const [first, other] = [statistics.of(source), second ? statistics.of(second) : undefined];
  const loading = first.loading || !!other?.loading;
  const failed = [first, other].find((s) => s?.error && !s.loading)?.error;
  const opening = useOpening(fens);

  // The arrow on the board belongs to one position; it goes away with the pointer, the position or the window.
  const [pointed, setPointed] = useState<{ fen: string; uci: string } | null>(null);
  const arrow = pointed?.fen === fen ? pointed.uci : null;
  const family = source === "broadcasts" ? MASTERS : source;
  useEffect(() => {
    if (!arrow) return;
    boards.hint(board, id, { fen, uci: arrow, family, cp: null, mate: null });
    return () => boards.hint(board, id, null);
  }, [board, id, fen, arrow, family]);

  const [expanded, setExpanded] = useState(false);
  useEffect(() => setExpanded(false), [fen]);

  const choose = (change: { source?: string; compare?: string }) => {
    if (change.source === MASTERS || change.compare === MASTERS) live.set({ allowed: true });
    const { compare: _, sort: __, descending: ___, ...rest } = options;
    const compare = "compare" in change ? change.compare : options.compare;
    update({ source: change.source ?? source, options: { ...rest, ...(compare !== undefined && { compare }) } });
  };
  const filters = shown.reduce((n, s) => n + Object.keys(filterOf(options, s)).length, 0);
  const setFilter = (source: string, change: Parameters<typeof withFilter>[2]) => update({ options: withFilter(options, source, change) });

  const empty = first.fen === fen && !loading && first.data?.total === 0 && (!other || other.data?.total === 0);
  const end = useEnd(source, fens, options, empty);

  const column = options.sort;
  const table: TableProps = {
    turn,
    number: moveNumber(fen),
    next: nodeAt(tree, [...path, 0])?.uci,
    sorting: typeof column === "string" ? { column, descending: options.descending !== false } : undefined,
    sort: ({ column, descending }) => set({ sort: column, descending }),
    expanded,
    expand: setExpanded,
    play(uci) {
      // Older results may still be on screen while the new position loads.
      if (first.fen === fen) boards.play(board, uci);
    },
    point: (uci) => setPointed(uci && first.fen === fen ? { fen, uci } : null),
  };

  const label = (source: string, position?: number): ReactNode => (
    <span className="flex items-center gap-1.5 whitespace-nowrap">
      {position === undefined ? <Chip kind={source} /> : <Dot source={source} second={position === 1} />}
      {nameOf(source)}
    </span>
  );
  const picker = (value: string, change: (source: string) => void, name: string, className?: string) => (
    <Select aria-label={name} className={cn("min-w-0 shrink", className)} value={value} onChange={(e) => change(e.target.value)}>
      {sources.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </Select>
  );

  const content = () => {
    if (waiting) {
      return (
        <State actions={<Button variant="default" onClick={() => live.set({ allowed: true })}>{t("explorer.allowLive")}</Button>}>{t("explorer.liveNotice")}</State>
      );
    }
    if (failed) return <Problem error={failed} retry={statistics.retry} />;
    if (!first.data || (second && !other?.data)) return <State>{t("common.loading")}</State>;
    if (empty) {
      const last = end.data ?? null;
      const node = last === null ? undefined : nodes[last - 1];
      const place = node && `${moveNumber(fens[(last ?? 0) - 1] ?? "")}${node.san}`;
      const where = last !== null && last < path.length;
      return (
        <State
          actions={
            <>
              {where && (
                <Button onClick={() => boards.go(board, path.slice(0, last))}>
                  {node ? (
                    <span>
                      {t("explorer.backTo")} {moveNumber(fens[last - 1] ?? "")}
                      <San san={node.san} />
                    </span>
                  ) : (
                    t("explorer.backToStart")
                  )}
                </Button>
              )}
              {!where && !end.loading && path.length > 0 && <Button onClick={() => boards.step(board, "previous")}>{t("explorer.back")}</Button>}
              {filters > 0 && <Button onClick={() => update({ options: shown.reduce((o, s) => withFilter(o, s, { collection: undefined, player: undefined, color: undefined, minElo: undefined, from: undefined }), options) })}>{t("explorer.resetFilter")}</Button>}
            </>
          }
        >
          {boardInfo(fen).over
            ? t("explorer.over")
            : first.data.games.length > 0
              ? t("explorer.gamesEnd", { name: nameOf(source) })
              : place
                ? t("explorer.ends", { name: nameOf(source), move: place })
                : t(filters ? "explorer.nothingFiltered" : "explorer.nothing", { name: nameOf(source) })}
        </State>
      );
    }
    return (
      <div className={cn("transition-opacity duration-150", loading && "opacity-55 delay-150")} aria-busy={loading}>
        {second && other?.data ? (
          <CompareTable {...table} a={first.data} b={other.data} sources={[source, second]} names={[nameOf(source), nameOf(second)]} />
        ) : (
          <MoveTable {...table} data={first.data} mine={source === MINE ? undefined : mine} />
        )}
      </div>
    );
  };

  const own = statistics.of(MINE);
  const mine = own.data && own.fen === first.fen ? new Map(own.data.moves.map((m) => [m.uci, gamesOf(m)])) : undefined;
  const contrast = second && first.data && other?.data && !failed && !waiting && !empty ? { a: first.data, b: other.data } : undefined;
  const striking = contrast && standout(compare(contrast.a, contrast.b, turn));
  const share = (value = 0) => value.toLocaleString(language, { style: "percent" });

  return (
    <Panel>
      <Toolbar className="flex-nowrap">
        {second ? (
          <>
            <Dot source={source} />
            {picker(source, (s) => choose(s === second ? { source: s, compare: source } : { source: s }), t("explorer.firstSource"))}
            <Button size="icon" variant="ghost" className="hidden @sm:inline-flex" aria-label={t("explorer.swap")} title={t("explorer.swap")} onClick={() => choose({ source: second, compare: source })}>
              <ArrowLeftRight />
            </Button>
            <Dot source={second} second />
            {picker(second, (s) => choose(s === source ? { source: second, compare: s } : { compare: s }), t("explorer.secondSource"))}
          </>
        ) : (
          <>
            {picker(source, (s) => choose({ source: s }), t("explorer.source"), tabs ? "@min-[30rem]:hidden" : undefined)}
            <div role="group" aria-label={t("explorer.source")} className={cn("hidden overflow-hidden rounded-md border border-border", tabs && "@min-[30rem]:flex")}>
              {sources.map((s) => {
                const active = s.id === source;
                const total = statistics.of(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={active}
                    aria-label={s.name}
                    title={s.name}
                    className={cn(
                      "flex h-6.5 cursor-pointer items-center gap-1.5 border-l border-border px-2 whitespace-nowrap text-muted-foreground outline-none first:border-l-0 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                      active && "bg-muted font-semibold text-foreground",
                    )}
                    onClick={() => choose({ source: s.id })}
                  >
                    <Chip kind={s.id} />
                    {s.id === MINE && <span className="@3xl:hidden">{t("explorer.mineShort")}</span>}
                    <span className={cn((!active || s.id === MINE) && "hidden @3xl:inline")}>{s.name}</span>
                    {s.id === MASTERS && !active && <span className="@3xl:hidden">{t("explorer.live")}</span>}
                    {total.data && <span className={cn("font-normal", active && "hidden @3xl:inline", total.loading && "opacity-50")}>{num(total.data.total)}</span>}
                  </button>
                );
              })}
            </div>
          </>
        )}
        <BoardSelect value={board} onChange={(n) => update({ board: n })} />
      </Toolbar>

      <div className="flex shrink-0 items-center gap-1 border-b border-border py-0.5 pr-1.5 pl-2.5">
        <p className="mr-auto min-w-0 truncate" title={opening ? `${opening.eco} ${opening.name}` : undefined}>
          {opening ? (
            <>
              <span className="mr-1.5 font-mono text-[11px]">{opening.eco}</span>
              <span className="font-semibold">{opening.name}</span>
            </>
          ) : (
            <span className="text-muted-foreground">{t(fen === START_FEN ? "explorer.start" : "explorer.unnamed")}</span>
          )}
        </p>
        <Button size="small" variant="ghost" aria-label={t("explorer.compare")} title={t("explorer.compareTitle")} aria-pressed={!!second} onClick={() => choose({ compare: second ? undefined : source === MINE ? (local?.[0]?.id ?? MASTERS) : MINE })}>
          {second ? <X /> : <Columns2 />}
          <span className="hidden @sm:inline">{t("explorer.compare")}</span>
        </Button>
        <Button size="small" variant="ghost" aria-label={t("explorer.filter")} title={t("explorer.filter")} aria-expanded={!!options.filters} className={cn(!!options.filters && "bg-muted text-foreground")} onClick={() => set({ filters: !options.filters })}>
          <ListFilter />
          <span className="hidden @sm:inline">{t("explorer.filter")}</span>
          {filters > 0 && <span className="rounded-[4px] bg-primary px-1 text-[10.5px] leading-4 font-bold text-primary-foreground">{filters}</span>}
        </Button>
      </div>

      {options.filters && (
        <div className="shrink-0 divide-y divide-border border-b border-border">
          {shown.map((s, i) => (
            <FilterRow key={s} source={s} name={second ? <span className="font-semibold">{label(s, i)}</span> : null} filter={filterOf(options, s)} change={(c) => setFilter(s, c)} />
          ))}
        </div>
      )}

      <div className="min-h-26 flex-1 overflow-y-auto">{content()}</div>

      {contrast && (
        <p className="shrink-0 border-t border-border px-2.5 py-1.5 text-muted-foreground">
          {striking ? (
            <>
              {t("explorer.striking")}{" "}
              <strong className="font-semibold text-foreground">
                {moveNumber(fen)}
                <San san={striking.san} />
              </strong>
              {": "}
              {t("explorer.strikingShares", { a: nameOf(source), shareA: share(striking.a?.share), b: nameOf(second ?? ""), shareB: share(striking.b?.share) })}
            </>
          ) : (
            t(Math.min(contrast.a.total, contrast.b.total) < 30 ? "explorer.tooFew" : "explorer.alike")
          )}
        </p>
      )}
      {!waiting && !failed && !loading && (
        <Examples
          board={board}
          ply={tree.start === START_FEN ? path.length : undefined}
          groups={shown.map((s) => ({ source: s, name: label(s), games: statistics.of(s).data?.games ?? [] }))}
          open={!!options.games}
          toggle={() => set({ games: !options.games })}
        />
      )}
    </Panel>
  );
}
