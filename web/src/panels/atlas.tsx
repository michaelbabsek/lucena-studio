import { ArrowUp, CornerUpLeft, List, Network, SlidersHorizontal } from "lucide-react";
import { type ComponentProps, type ReactNode, useEffect, useMemo, useState } from "react";
import { openPosition } from "@/lib/actions";
import { cn } from "@/lib/cn";
import { useRemote, useSources } from "@/lib/data";
import { nodesAlong } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { boardOf, boards, state, useBoard } from "@/lib/state";
import { Button } from "@/ui/button";
import { Input, Select } from "@/ui/field";
import { San } from "@/ui/san";
import { AtlasChart } from "./atlas-chart";
import { AtlasCard, AtlasDetail, type Versus, useGames } from "./atlas-detail";
import { AtlasList } from "./atlas-list";
import { type AtlasQuery, SCORE_FILLS, SCORE_LIMITS, SHARE_FILLS, SHARE_LIMITS, find, layout, lineTo, loadAtlas, moveNumber, replay, scoreStep, shareStep } from "./atlas-tree";
import { BoardSelect, Footer, Message, Panel, Toolbar } from "./shared";
import type { PanelProps } from "./types";

/** The reference every comparison is made with. */
const MASTERS = "broadcasts";
const DEPTHS = [4, 5, 6, 7, 8];
const ELOS = [2000, 2200, 2400, 2500, 2600, 2700];
const MINIMA = [2, 5, 10, 50, 200];

/** Where the picture starts: moves in UCI after a position. */
interface Place {
  start: string;
  moves: string[];
}

function placeOf(board: number): Place {
  const { tree, path } = boardOf(board);
  return { start: tree.start, moves: nodesAlong(tree, path).map((n) => n.uci) };
}

/** Puts the moves on the board. Known moves are followed, new ones become variations. */
function show(board: number, { start, moves }: Place) {
  if (boardOf(board).tree.start === start) {
    boards.go(board, []);
    boards.play(board, ...moves);
  } else {
    openPosition(start, { newBoard: true });
    boards.play(state.get().active, ...moves);
  }
}

/** The moves that lead from one place to another further down, or undefined. */
const beyond = (from: Place, to: Place) =>
  from.start === to.start && from.moves.length <= to.moves.length && from.moves.every((m, i) => m === to.moves[i]) ? to.moves.slice(from.moves.length) : undefined;

export default function AtlasPanel({ params, update }: PanelProps) {
  const { t, num } = useI18n();
  const games = useGames();
  const number = params.board ?? 1;
  const board = useBoard(number);
  const options = params.options ?? {};
  const set = (change: Record<string, string | number | boolean>) => update({ options: { ...options, ...change } });
  const text = (name: string) => String(options[name] ?? "");
  const amount = (name: string) => Number(options[name] ?? 0);

  const link = text("link") || "follow";
  const [place, setPlace] = useState(() => placeOf(number));
  useEffect(() => {
    if (link !== "free") setPlace(placeOf(number));
  }, [board.tree, board.path, number, link]);

  const listed = useSources().data;
  const sources = listed ?? [];
  const source = params.source && (!listed || listed.some((s) => s.id === params.source)) ? params.source : "mine";
  const nameOf = (id: string) => (id === "mine" ? t("atlas.mine") : (sources.find((s) => s.id === id)?.name ?? id));
  const player = text("player").trim();
  const comparable = sources.some((s) => s.id === MASTERS);
  const swapped = source === MASTERS && !player;
  const versus: Versus | null =
    options.view === "versus" && comparable ? { first: swapped ? nameOf("mine") : player || nameOf(source), second: nameOf(MASTERS), swapped } : null;

  const steps = useMemo(() => replay(place.start, place.moves), [place]);
  const fen = steps.at(-1)?.fen ?? place.start;
  const elo = amount("elo") || undefined;
  const query: AtlasQuery = {
    source,
    fen: place.start,
    moves: place.moves.join(","),
    depth: 8,
    min: amount("min") || undefined,
    // Ratings choose the reference games to learn from, not which of the user's own games count.
    minElo: versus && source === "mine" ? undefined : elo,
    player: player || undefined,
    color: (player && text("color")) || undefined,
    against: versus ? (swapped ? "mine" : MASTERS) : undefined,
    againstMinElo: versus && !swapped ? elo : undefined,
  };
  const revision = state.use((s) => s.revision);
  const shown = useRemote(listed ? JSON.stringify([query, revision]) : null, async (signal): Promise<Shown> => {
    const atlas = await loadAtlas(query, signal);
    return { atlas, place, fen, from: shown.data?.place ?? place };
  });
  const data = shown.data;
  const cells = useMemo(() => (data ? layout(data.atlas) : []), [data]);

  const [current, setCurrent] = useState<number | null>(null);
  const [kept, setKept] = useState<number | null>(null);
  const point = (index: number | null) => {
    setCurrent(index);
    if (index !== null) setKept(index);
  };
  useEffect(() => {
    setCurrent(null);
    setKept(null);
  }, [place, data]);

  const go = (next: Place) => {
    setPlace(next);
    if (link === "both") show(number, next);
  };
  const placeAt = (index: number): Place => ({ start: place.start, moves: [...(data?.place.moves ?? []), ...lineTo(cells, index).map((c) => c.uci)] });
  const open = (index: number) => go(placeAt(index));
  const back = () => place.moves.length && go({ ...place, moves: place.moves.slice(0, -1) });
  const play = (index: number | null) => show(number, index === null ? place : placeAt(index));

  const fills = useMemo(
    () =>
      cells.map((c) => {
        if (!versus) return SCORE_FILLS[scoreStep(c, data?.atlas.average ?? 50) + 3] ?? null;
        const step = shareStep(c, versus.swapped);
        return step === null ? null : (SHARE_FILLS[step + 3] ?? null);
      }),
    [cells, data, !versus, versus?.swapped],
  );

  const on = data && beyond(data.place, place);
  const zoom = on?.length ? find(cells, on) : undefined;
  const origin = data && find(cells, beyond(data.place, data.from) ?? []);
  const cell = kept === null ? undefined : cells[kept];
  const total = data ? data.atlas.games.reduce((a, b) => a + b, 0) : 0;
  const known = data?.place.moves.length ?? 0;
  const line = useMemo(() => (cell && data ? replay(data.place.start, [...data.place.moves, ...lineTo(cells, cell.index).map((c) => c.uci)]) : steps), [cell, cells, data, steps]);
  const facts = {
    start: place.start,
    moves: line,
    known: cell ? known : 0,
    cell,
    results: cell?.results ?? data?.atlas.games ?? [0, 0, 0],
    name: cell?.name ?? data?.atlas.opening?.name ?? "",
    eco: cell?.eco ?? data?.atlas.opening?.eco ?? "",
    versus,
    flipped: board.flipped,
  } satisfies ComponentProps<typeof AtlasCard>;
  const filters = Number(!!elo) + Number(!!player) + Number(!!amount("min"));

  return (
    <Panel>
      <Toolbar>
        <Select aria-label={t("atlas.source")} value={source} onChange={(e) => update({ source: e.target.value })} className="min-w-0 max-w-36 @xl:max-w-none">
          <option value="mine">{nameOf("mine")}</option>
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        {comparable && (
          <Select className="max-w-28 min-w-0 @xl:max-w-none" aria-label={t("atlas.colours")} value={versus ? "versus" : "results"} onChange={(e) => set({ view: e.target.value })}>
            <option value="results">{t("atlas.results")}</option>
            <option value="versus">{t("atlas.versus")}</option>
          </Select>
        )}
        <Button size="icon" aria-pressed={!!options.list} title={t(options.list ? "atlas.asPicture" : "atlas.asList")} aria-label={t("atlas.asList")} onClick={() => set({ list: !options.list })}>
          {options.list ? <Network /> : <List />}
        </Button>
        <Button size={filters ? "default" : "icon"} aria-expanded={!!options.settings} title={t("atlas.settings")} aria-label={t("atlas.settings")} onClick={() => set({ settings: !options.settings })}>
          <SlidersHorizontal />
          {filters > 0 && num(filters)}
        </Button>
        <BoardSelect value={number} onChange={(n) => update({ board: n })} />
      </Toolbar>
      {options.settings && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-muted px-2.5 py-2 text-muted-foreground [&_label]:flex [&_label]:items-center [&_label]:gap-1.5">
          <label>
            {t("atlas.link")}
            <Select value={link} onChange={(e) => set({ link: e.target.value })}>
              <option value="follow">{t("atlas.linkFollow")}</option>
              <option value="both">{t("atlas.linkBoth")}</option>
              <option value="free">{t("atlas.linkFree")}</option>
            </Select>
          </label>
          <Choice label={t("atlas.depth")} all={t("atlas.auto")} value={amount("depth")} values={DEPTHS} onChange={(depth) => set({ depth })} />
          <Choice label={t("atlas.elo")} all={t("atlas.any")} value={amount("elo")} values={ELOS} onChange={(value) => set({ elo: value })} />
          <Choice label={t("atlas.min")} all={t("atlas.any")} value={amount("min")} values={MINIMA} onChange={(min) => set({ min })} />
          <label>
            {t("atlas.player")}
            <Input
              key={text("player")}
              className="h-7 w-32"
              defaultValue={text("player")}
              placeholder={t("atlas.anyone")}
              onBlur={(e) => e.target.value !== text("player") && set({ player: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && set({ player: e.currentTarget.value })}
            />
          </label>
          {player && (
            <Select aria-label={t("atlas.color")} value={text("color")} onChange={(e) => set({ color: e.target.value })}>
              <option value="">{t("atlas.bothColours")}</option>
              <option value="white">{t("common.white")}</option>
              <option value="black">{t("common.black")}</option>
            </Select>
          )}
        </div>
      )}
      <nav aria-label={t("atlas.path")} className="flex h-8 shrink-0 items-center gap-1 border-b border-border px-2">
        <Button size="small" variant="ghost" className="px-1" disabled={!place.moves.length} title={t("atlas.back")} aria-label={t("atlas.back")} onClick={back}>
          <ArrowUp />
        </Button>
        {/* Reversed, so that a long line shows its end. */}
        <div className="flex min-w-0 flex-1 flex-row-reverse overflow-x-auto [scrollbar-width:none]">
          <ol className="mr-auto flex shrink-0 items-center">
            <Crumb active={!place.moves.length} onClick={() => go({ ...place, moves: [] })}>
              {t("atlas.start")}
            </Crumb>
            {steps.map((s, i) => {
              const { label, white } = moveNumber(place.start, i);
              return (
                <Crumb key={i} active={i === steps.length - 1} onClick={() => go({ ...place, moves: place.moves.slice(0, i + 1) })}>
                  {(white || i === 0) && label}
                  <San san={s.san} />
                </Crumb>
              );
            })}
          </ol>
        </div>
        <span className="hidden max-w-[45%] shrink-0 truncate pl-3 text-muted-foreground @md:block">{place.moves.length > 0 && data?.atlas.opening?.name}</span>
        <Button size="small" variant="ghost" className="px-1 @3xl:hidden" disabled={!place.moves.length} title={t("atlas.play")} aria-label={t("atlas.play")} onClick={() => play(null)}>
          <CornerUpLeft />
        </Button>
      </nav>
      {shown.error ? (
        <Message action={{ label: t("common.retry"), run: shown.reload }}>{t("common.failed", { reason: shown.error.message })}</Message>
      ) : !data ? (
        <Message>{t("atlas.loading")}</Message>
      ) : total === 0 ? (
        <Message action={place.moves.length ? { label: t("atlas.toStart"), run: () => go({ ...place, moves: [] }) } : undefined}>
          {t(filters ? "atlas.emptyFiltered" : source === "mine" && !place.moves.length ? "atlas.emptyMine" : "atlas.empty", { source: nameOf(source) })}
        </Message>
      ) : cells.length === 0 ? (
        <Message action={place.moves.length ? { label: t("atlas.back"), run: back } : undefined}>{t("atlas.end", { games: games(total) })}</Message>
      ) : (
        <div className={cn("flex min-h-0 flex-1 transition-opacity", shown.loading && "opacity-50 delay-300")}>
          {options.list ? (
            <AtlasList key={data.fen} cells={cells} fen={data.fen} versus={versus} onCurrent={setKept} onOpen={open} />
          ) : (
            <AtlasChart
              cells={cells}
              fen={data.fen}
              depth={amount("depth")}
              fills={fills}
              zoom={zoom}
              origin={origin}
              current={current}
              onCurrent={point}
              onOpen={open}
              onBack={back}
              onPlay={play}
              card={<AtlasCard {...facts} />}
            />
          )}
          <AtlasDetail {...facts} replies={cells.filter((c) => c.parent === (cell?.index ?? -1))} onOpen={open} onPlay={() => play(cell?.index ?? null)} />
        </div>
      )}
      <Footer className="justify-between">
        <Legend versus={versus} average={data?.atlas.average} />
        <span className={cn("hidden shrink-0 @md:block", shown.loading && "opacity-60")}>{games(total)}</span>
      </Footer>
    </Panel>
  );
}

interface Shown {
  atlas: Awaited<ReturnType<typeof loadAtlas>>;
  place: Place;
  fen: string;
  /** What was shown before, to zoom out from there. */
  from: Place;
}

function Crumb({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <li className="flex items-center text-muted-foreground not-first:before:content-['›']">
      <button
        type="button"
        aria-current={active ? "location" : undefined}
        onClick={onClick}
        className={cn("cursor-pointer rounded-md px-1.5 py-0.5 whitespace-nowrap outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", active && "font-semibold text-foreground")}
      >
        {children}
      </button>
    </li>
  );
}

function Choice({ label, all, value, values, onChange }: { label: string; all: string; value: number; values: number[]; onChange: (value: number) => void }) {
  return (
    <label>
      {label}
      <Select value={value} onChange={(e) => onChange(Number(e.target.value))}>
        <option value={0}>{all}</option>
        {values.map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </Select>
    </label>
  );
}

function Legend({ versus, average }: { versus: Versus | null; average: number | undefined }) {
  const { t } = useI18n();
  const limits = versus ? SHARE_LIMITS : SCORE_LIMITS;
  const hint = versus ? t("atlas.legendVersus", { first: versus.first, second: versus.second }) : t("atlas.legendResults", { average: Math.round(average ?? 50) });
  return (
    <span className="flex min-w-0 items-center gap-2" title={hint}>
      <span className="truncate">{versus ? t("atlas.rarer") : t("atlas.goodBlack")}</span>
      <span className="flex shrink-0 gap-px" role="img" aria-label={hint}>
        {(versus ? SHARE_FILLS : SCORE_FILLS).map((f, i) => (
          <i key={i} className="h-2.5 w-2.5 first:rounded-l-[3px] last:rounded-r-[3px] @sm:w-4 @xl:w-6" style={f} title={i === 3 ? `±${limits[0]}` : `${i < 3 ? "−" : "+"}${limits[Math.abs(i - 3) - 1]}`} />
        ))}
      </span>
      <span className="truncate">
        {versus ? t("atlas.oftener") : t("atlas.goodWhite")}
        {versus && <span className="hidden @md:inline">: {versus.first}</span>}
      </span>
    </span>
  );
}
