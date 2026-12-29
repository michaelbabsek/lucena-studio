import { Play, Square } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { type Tree, header } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/ui/button";
import { San } from "@/ui/san";
import { type Humanity, post } from "./levels-data";
import { type Mainline } from "./report-data";
import { type Strength, bestLevel, estimate } from "./report-elo";
import { type Colour, PHASES, phaseStarts, turnOf } from "./report-score";
import { Swatch } from "./report-parts";
import { type GamePitfalls, PitfallDetail, PitfallsSection } from "./report-pitfalls";
import { Message, Toolbar } from "./shared";

/** Half moves per request, so that the progress is visible and a stop takes effect soon. */
const STEP = 4;
const REMEMBERED = 5_000;

/** Shares of all levels by network and moves up to there. The backend only keeps them for a while. */
const known = new Map<string, number[]>();
const levelsOf = new Map<string, number[]>();

function useHumanGame(engine: string, { game, key }: Mainline) {
  const [, redraw] = useState(0);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const keys = useMemo(() => game.moves.map((_, i) => `${engine}|${game.start ?? ""}|${game.moves.slice(0, i + 1).join(" ")}`), [engine, key]);
  const plies = keys.map((k) => known.get(k));

  const stop = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    setRunning(false);
  }, []);
  useEffect(() => {
    setError(null);
    return stop;
  }, [keys, stop]);

  const run = async () => {
    stop();
    const mine = new AbortController();
    abort.current = mine;
    setError(null);
    setRunning(true);
    if (known.size > REMEMBERED) known.clear();
    try {
      for (let from = keys.findIndex((k) => !known.has(k)); from >= 0; from = keys.findIndex((k) => !known.has(k))) {
        // The backend remembers the moves before, so asking for the beginning again costs nothing.
        const answer = await post<Humanity>("/game", { ...game, engine, moves: game.moves.slice(0, from + STEP) }, mine.signal);
        if (mine.signal.aborted) return;
        levelsOf.set(engine, answer.levels);
        answer.plies.forEach((p, i) => known.set(keys[i] as string, p));
        redraw((n) => n + 1);
      }
    } catch (e) {
      if (!mine.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    }
    if (abort.current === mine) stop();
  };
  return { plies, levels: levelsOf.get(engine) ?? [], running, error, run: () => void run(), stop };
}

interface HumanReportProps {
  engine: string;
  tree: Tree;
  mainline: Mainline;
  /** Half moves of the main line that are on the board. */
  current: number;
  names: Record<Colour, string>;
  onGo: (ply: number) => void;
  /** The choice of the engine and of the board, the same as in the report of an engine that calculates. */
  choice: ReactNode;
  board: ReactNode;
  pitfalls: GamePitfalls;
}

/** What the moves of this game say about the strength of both players, and for every move the level that plays it most often. */
export function HumanReport({ engine, tree, mainline, current, names, onGo, choice, board, pitfalls }: HumanReportProps) {
  const { t, num } = useI18n();
  const { moves } = mainline;
  const { plies, levels, running, error, run, stop } = useHumanGame(engine, mainline);
  const first = turnOf(tree.start);
  const starts = useMemo(() => phaseStarts([tree.start, ...moves.map((m) => m.fen)]), [tree.start, moves]);
  const players = estimate(plies, levels, first, starts);
  const done = plies.filter(Boolean).length;
  const colours: Colour[] = ["white", "black"];
  const elo = (s: Strength | null) => (s ? String(s.elo) : "–");
  const real: Record<Colour, string> = { white: header(tree, "WhiteElo"), black: header(tree, "BlackElo") };

  const cell = (i: number) => {
    const move = moves[i];
    if (!move) return <td key={i} />;
    const percent = plies[i];
    const level = percent ? bestLevel(percent) : null;
    return (
      <td key={i} className="p-0">
        <button
          type="button"
          aria-current={current === i + 1 || undefined}
          title={level === null ? (percent ? t("report.noLevel") : undefined) : t("report.levelHint", { elo: levels[level] ?? 0, percent: num(Math.round(percent?.[level] ?? 0)) })}
          onClick={() => onGo(i + 1)}
          className="flex w-full cursor-pointer items-baseline justify-between gap-2 rounded-sm px-1.5 py-[3px] text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-[current=true]:bg-selected"
        >
          <b className="font-semibold">
            <San san={move.san} />
          </b>
          <span className="text-muted-foreground">{level === null ? (percent ? "–" : "") : levels[level]}</span>
        </button>
      </td>
    );
  };
  // A game that Black begins has an empty first cell.
  const offset = first === "white" ? 0 : -1;
  const rows = Array.from({ length: Math.ceil((moves.length - offset) / 2) }, (_, i) => i * 2 + offset);
  const number = Number(tree.start.split(" ")[5] ?? 1);

  return (
    <>
      <Toolbar>
        {running ? (
          <Button onClick={stop}>
            <Square aria-hidden="true" />
            {t("report.stop")}
          </Button>
        ) : (
          done < moves.length && (
            <Button variant="default" onClick={run}>
              <Play aria-hidden="true" />
              {t(done ? "report.continue" : "report.analyse")}
            </Button>
          )
        )}
        {choice}
        {running && (
          <span role="progressbar" aria-label={t("report.analyse")} aria-valuemin={0} aria-valuemax={moves.length} aria-valuenow={done} className="text-muted-foreground">
            {t("report.progress", { done, total: moves.length })}
          </span>
        )}
        {board}
      </Toolbar>
      {error && (
        <p role="alert" className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-destructive">
          {t("common.failed", { reason: error })}
          <Button size="small" onClick={run}>
            {t("common.retry")}
          </Button>
        </p>
      )}
      <PitfallDetail pitfalls={pitfalls} />
      {pitfalls.open ? null : !done && !pitfalls.search ? (
        <Message>{t("report.introHuman")}</Message>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <div className="grid gap-x-7 gap-y-4 @2xl:grid-cols-2">
            <section className="grid content-start gap-2.5">
              <table className="w-full table-fixed" aria-label={t("report.predicted")}>
                <thead>
                  <tr>
                    <td className="w-[36%]" />
                    {colours.map((c) => (
                      <th key={c} scope="col" title={names[c]} className="pl-2 font-semibold">
                        <span className="flex items-center justify-end gap-1.5">
                          <Swatch colour={c} />
                          <span className="truncate">{names[c].split(",")[0]}</span>
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <Row label={t("report.predicted")} cells={colours.map((c) => <span className="font-display text-[22px] leading-7 font-semibold">{elo(players[c].all)}</span>)} />
                  <Row label={t("report.range")} cells={colours.map((c) => players[c].all?.range.join("–") ?? "–")} />
                  {(real.white || real.black) && <Row label={t("report.realElo")} cells={colours.map((c) => real[c] || "–")} />}
                  <Row label={t("report.countedMoves")} cells={colours.map((c) => num(players[c].moves))} />
                  {PHASES.filter((p) => players.white.phases[p] !== null || players.black.phases[p] !== null).map((p, i) => (
                    <Row key={p} className={cn("text-muted-foreground", i === 0 && "border-t border-border")} label={t(`report.${p}`)} cells={colours.map((c) => elo(players[c].phases[p]))} />
                  ))}
                </tbody>
              </table>
              <p className="max-w-[60ch] text-pretty text-muted-foreground">{t("report.predictedHint")}</p>
            </section>
            <section>
              <h3 className="heading pb-1">{t("report.levelPerMove")}</h3>
              <table className="w-full max-w-96 table-fixed" aria-label={t("report.levelPerMove")}>
                <tbody>
                  {rows.map((i, n) => (
                    <tr key={i}>
                      <th scope="row" className="w-9 text-left font-normal text-muted-foreground">
                        {number + n}.
                      </th>
                      {cell(i)}
                      {cell(i + 1)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
          <PitfallsSection pitfalls={pitfalls} names={names} busy={running} />
        </div>
      )}
    </>
  );
}

function Row({ label, cells, className }: { label: string; cells: ReactNode[]; className?: string }) {
  return (
    <tr className={className}>
      <th scope="row" className="truncate py-[3px] pr-2 text-left font-normal text-muted-foreground">
        {label}
      </th>
      {cells.map((c, i) => (
        <td key={i} className="py-[3px] pl-2 text-right">
          {c}
        </td>
      ))}
    </tr>
  );
}
