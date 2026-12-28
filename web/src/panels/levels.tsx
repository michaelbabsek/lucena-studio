import { ChartLine, CornerDownLeft, Table2 } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useEngines, useRemote } from "@/lib/data";
import { formatScore } from "@/lib/engine";
import { fenAt, mainlineEnd, nodeAt } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { boards, state, useBoard } from "@/lib/state";
import { DEFAULT_ELO, humanModels, modelOf } from "@/lib/strength";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Select } from "@/ui/field";
import { San } from "@/ui/san";
import { ScoreChip } from "@/ui/score";
import { COLOURS, LevelsChart, type Row } from "./levels-chart";
import { type Chances, type Judged, type Verdict, markOf, ranges, scale, shownMoves, typicalMistakes, useChances, useHumanity } from "./levels-data";
import { HumanCurve } from "./levels-human";
import { LevelsTable } from "./levels-table";
import { BoardSelect, Message, Panel, Toolbar } from "./shared";
import { ModelSelect } from "./strength";
import type { PanelProps } from "./types";

const SETTING = "level";
/** Which network answers. */
const NETWORK = "levels-network";
/** Distance of the levels, as in server/src/level.rs. */
const STEP = 200;

/** The best move of a Stockfish window on this board, which usually searches deeper than the server's check. */
function useBestHint(board: number, fen: string): string | undefined {
  return state.use((s) => Object.values(s.hints[board] ?? {}).find((h) => h.family === "stockfish" && h.fen === fen)?.uci);
}

export default function LevelsPanel({ params, update }: PanelProps) {
  const { t } = useI18n();
  const number = params.board ?? 1;
  const board = useBoard(number);
  const fen = fenAt(board.tree, board.path);
  const engines = useEngines();
  const saved = useRemote(SETTING, () => api.setting<number>(SETTING));
  const network = useRemote(NETWORK, () => api.setting<string>(NETWORK));
  const models = humanModels(engines.data ?? []);
  const ready = network.data !== undefined || network.error !== null;
  const model = modelOf(models, String(params.options?.network ?? network.data ?? "")) ?? models[0];
  const { key, chances, verdict } = useChances(ready ? model?.id : undefined, board.tree, board.path);
  const human = useHumanity(ready ? model?.id : undefined, board.tree, board.path);
  const hint = useBestHint(number, fen);

  const ratings = !model ? [] : Array.from({ length: Math.floor((model.max - model.min) / STEP) + 1 }, (_, i) => model.min + i * STEP);
  const wanted = Number(params.options?.level ?? saved.data ?? DEFAULT_ELO);
  const own = ratings.reduce((best, r, i) => (Math.abs(r - wanted) < Math.abs((ratings[best] ?? 0) - wanted) ? i : best), 0);
  const table = params.options?.view === "table";
  const option = (change: Record<string, string | number>) => update({ options: { ...params.options, ...change } });
  const choose = (level: number) => {
    const rating = ratings[level];
    if (rating === undefined) return;
    option({ level: rating });
    void api.saveSetting(SETTING, rating).catch(() => undefined);
  };

  const current = chances.data?.key === key;
  // Another network may have other levels; its numbers must not meet the old scale.
  const fits = (levels: number[] | undefined) => levels?.join() === ratings.join();
  const value = fits(chances.data?.value.levels) ? chances.data?.value : undefined;
  const judged = verdict.data?.key === key ? verdict.data.value : undefined;
  let content;
  if (engines.data && ratings.length === 0) content = <Message>{t("levels.missing")}</Message>;
  else if (chances.error) content = <Message action={{ label: t("common.retry"), run: chances.reload }}>{t("common.failed", { reason: chances.error.message })}</Message>;
  else if (!value || ratings.length === 0) content = <Message>{t("levels.starting")}</Message>;
  else if (value.moves.length === 0) content = <Message>{t("levels.over")}</Message>;
  else
    content = (
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* While the next position loads (a few milliseconds) the old picture stays, but cannot be clicked. */}
        <div className={cn("grid gap-4 p-3", !current && "pointer-events-none")}>
          <Position
            chances={value}
            verdict={judged}
            error={verdict.error}
            onRetry={verdict.reload}
            best={current ? (hint ?? judged?.best ?? undefined) : undefined}
            played={nodeAt(board.tree, [...board.path, 0])?.uci}
            own={own}
            table={table}
            onOwn={choose}
            onPlay={(uci) => boards.play(number, uci)}
          />
          {human.data && fits(human.data.levels) && (
            <HumanCurve
              start={board.tree.start}
              nodes={human.nodes}
              data={human.data}
              level={own}
              ply={board.path.length}
              onPly={(ply) => boards.go(number, mainlineEnd(board.tree, board.path).slice(0, ply))}
            />
          )}
        </div>
      </div>
    );

  return (
    <Panel>
      <Toolbar>
        <label className="flex items-center gap-2">
          <span className="sr-only @sm:not-sr-only">{t("levels.own")}</span>
          <Select title={t("levels.own")} value={ratings[own] ?? ""} onChange={(e) => choose(ratings.indexOf(Number(e.target.value)))}>
            {ratings.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
        </label>
        {model && (
          <ModelSelect
            models={models}
            value={model.id}
            onChange={(m) => {
              option({ network: m.id });
              void api.saveSetting(NETWORK, m.id).catch(() => undefined);
            }}
          />
        )}
        <div className="flex gap-1">
          <Button size="icon" aria-pressed={!table} aria-label={t("levels.chart")} title={t("levels.chart")} onClick={() => option({ view: "chart" })}>
            <ChartLine />
          </Button>
          <Button size="icon" aria-pressed={table} aria-label={t("levels.table")} title={t("levels.table")} onClick={() => option({ view: "table" })}>
            <Table2 />
          </Button>
        </div>
        <BoardSelect value={number} onChange={(n) => update({ board: n })} />
      </Toolbar>
      {content}
    </Panel>
  );
}

const scoreText = (score: Judged | undefined) => (score ? (score.mate === 0 ? "#" : formatScore(score)) : "");

/** Moves that Stockfish has not looked at yet have none. */
const Judgement = ({ of }: { of: Judged | undefined }) => (of ? <ScoreChip value={of} /> : <span />);

function Position({ chances, verdict, error, best, played, own, table, onRetry, onOwn, onPlay }: {
  chances: Chances;
  verdict: Verdict | undefined;
  error: Error | null;
  best: string | undefined;
  played: string | undefined;
  own: number;
  table: boolean;
  onRetry: () => void;
  onOwn: (level: number) => void;
  onPlay: (uci: string) => void;
}) {
  const { t, language } = useI18n();
  const [hovered, setHovered] = useState<number | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const { levels } = chances;
  const last = levels.length - 1;
  const shown = Math.min(hovered ?? own, last);
  const percent = (p: number) => (p > 0 && p < 1 ? `< ${(0.01).toLocaleString(language, { style: "percent" })}` : (p / 100).toLocaleString(language, { style: "percent" }));

  const judged = new Map(verdict?.moves.map((m) => [m.uci, m]));
  const rows = shownMoves(chances.moves, [best, played], table ? 12 : 6, table ? 2 : 4).map((move): Row => {
    const score = judged.get(move.uci);
    const mark = move.uci === best ? "" : markOf(score?.loss);
    return { ...move, mark, role: move.uci === best ? "best" : mark ? "mistake" : "other", score: scoreText(score), played: move.uci === played };
  });
  // Sorted by the user's own level; reading another level changes the numbers, never the order.
  const list = rows.toSorted((a, b) => (b.percent[own] ?? 0) - (a.percent[own] ?? 0));
  const { top } = scale(Math.max(...rows.flatMap((r) => r.percent)));
  const rest = 100 - rows.reduce((sum, r) => sum + (r.percent[shown] ?? 0), 0);
  const bestMove = chances.moves.find((m) => m.uci === best);
  const favourite = chances.moves.reduce((a, b) => ((b.percent[own] ?? 0) > (a.percent[own] ?? 0) ? b : a));
  // The user's own level first, the others from weak to strong.
  const mistakes = (verdict ? typicalMistakes(chances, verdict, best) : []).map((m) => ({ ...m, mine: m.at.includes(own) }));
  mistakes.sort((a, b) => Number(b.mine) - Number(a.mine));
  const trap = mistakes[0]?.mine ? mistakes[0].move.uci : undefined;
  const found = Math.max(0, ...(bestMove?.percent ?? []));

  return (
    <>
      <div className="flex min-h-10 items-start gap-2.5">
        {bestMove ? (
          <>
            <button
              type="button"
              title={t("levels.play")}
              onClick={() => onPlay(bestMove.uci)}
              className="flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border px-2 font-semibold outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Chip kind="stockfish" />
              <San san={bestMove.san} />
            </button>
            <p className="pt-0.5 text-[15px]/5 font-medium text-pretty">
              {found < 3
                ? t("levels.hidden", { percent: percent(Math.max(1, Math.ceil(found))) })
                : t("levels.finding", { low: String(levels[0]), lowShare: percent(bestMove.percent[0] ?? 0), high: String(levels[last]), highShare: percent(bestMove.percent[last] ?? 0) })}
            </p>
          </>
        ) : (
          <p className="pt-0.5 text-[15px]/5 font-medium text-pretty">
            {t("levels.favourite", { level: String(levels[own]), percent: percent(favourite.percent[own] ?? 0) })} <San san={favourite.san} />
          </p>
        )}
      </div>

      {table ? (
        <LevelsTable levels={levels} rows={list} top={top} own={own} onOwn={onOwn} onPlay={onPlay} />
      ) : (
        <div className="grid items-start gap-x-5 gap-y-3 @lg:grid-cols-[minmax(0,1fr)_212px]">
          <LevelsChart levels={levels} rows={rows} own={own} shown={shown} trap={trap} focus={focus} onShow={setHovered} onOwn={onOwn} onFocus={setFocus} onPlay={onPlay} />
          <section>
            <h3 className="heading mb-1">{t(shown === own ? "levels.ownTitle" : "levels.levelTitle", { level: String(levels[shown]) })}</h3>
            <ul>
              {list.map((r) => (
                <li key={r.uci}>
                  <button
                    type="button"
                    title={t("levels.play")}
                    onClick={() => onPlay(r.uci)}
                    onPointerEnter={() => setFocus(r.uci)}
                    onPointerLeave={() => setFocus(null)}
                    onFocus={() => setFocus(r.uci)}
                    onBlur={() => setFocus(null)}
                    className="-mx-1 grid h-6 w-[calc(100%+8px)] cursor-pointer grid-cols-[62px_minmax(0,1fr)_38px_50px] items-center gap-1.5 rounded-[5px] px-1 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className={cn("flex items-center truncate", r.role !== "other" && "font-semibold")}>
                      <San san={r.san} />
                      {r.mark}
                      {r.played && <CornerDownLeft role="img" aria-label={t("levels.played")} className="ml-1 size-3 shrink-0 text-muted-foreground" />}
                    </span>
                    <span className="h-1.5">
                      <span
                        className="block h-full min-w-0.5 rounded-r-[3px] transition-[width] duration-150"
                        style={{ width: `${((r.percent[shown] ?? 0) / top) * 100}%`, background: COLOURS[r.role], opacity: r.role === "other" ? 0.6 : 1 }}
                      />
                    </span>
                    <span className="text-right font-semibold">{percent(r.percent[shown] ?? 0)}</span>
                    <Judgement of={judged.get(r.uci)} />
                  </button>
                </li>
              ))}
              {rest >= 1 && (
                <li className="grid h-6 grid-cols-[62px_minmax(0,1fr)_38px_50px] items-center gap-1.5 text-muted-foreground">
                  <span className="col-span-2">{t("levels.rest")}</span>
                  <span className="text-right">{percent(rest)}</span>
                </li>
              )}
            </ul>
          </section>
        </div>
      )}

      <section>
        <h3 className="heading mb-1">{t("levels.mistakes")}</h3>
        {!verdict && error ? (
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <p>{t("levels.unchecked", { reason: error.message })}</p>
            <Button size="small" onClick={onRetry}>
              {t("common.retry")}
            </Button>
          </div>
        ) : !verdict ? (
          <p className="text-muted-foreground">{t("levels.checking")}</p>
        ) : mistakes.length === 0 ? (
          <p className="text-muted-foreground">{t("levels.noMistakes")}</p>
        ) : (
          <ul className="grid gap-0.5">
            {mistakes.map((m) => {
              const at = m.mine ? own : m.at.reduce((a, b) => ((m.move.percent[b] ?? 0) > (m.move.percent[a] ?? 0) ? b : a));
              return (
                <li key={m.move.uci}>
                  <button
                    type="button"
                    title={t("levels.play")}
                    onClick={() => onPlay(m.move.uci)}
                    onPointerEnter={() => setFocus(m.move.uci)}
                    onPointerLeave={() => setFocus(null)}
                    className={cn(
                      "-mx-1.5 flex min-h-6 w-[calc(100%+12px)] cursor-pointer flex-wrap items-baseline gap-x-2 rounded-[5px] px-1.5 py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      m.mine ? "bg-selected" : "hover:bg-muted",
                    )}
                  >
                    <span className="w-14 shrink-0 font-semibold">
                      <San san={m.move.san} />
                      {markOf(m.loss)}
                    </span>
                    <span className="text-muted-foreground">
                      {t("levels.share", { percent: percent(m.move.percent[at] ?? 0), level: String(levels[at]) })}
                      {m.at.length > 1 && <span className="hidden @md:inline"> · {t("levels.typicalFor", { levels: ranges(levels, m.at) })}</span>}
                    </span>
                    <span className="ml-auto hidden text-muted-foreground @sm:inline" title={t("levels.cost")}>
                      <Judgement of={judged.get(best ?? "")} /> → <Judgement of={judged.get(m.move.uci)} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
