import { Pause, Play, SkipForward, StepBack, StepForward } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Explorer, type Source, api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useEngines, useRemote } from "@/lib/data";
import { formatScore, whiteShare } from "@/lib/engine";
import { type MoveNode, NAGS, describeLine, header } from "@/lib/game";
import { type Key, useI18n } from "@/lib/i18n";
import { Button } from "@/ui/button";
import { Chessboard } from "@/ui/chessboard";
import { Chip } from "@/ui/chip";
import { San } from "@/ui/san";
import { analyseGame } from "./home-actions";
import { type Score, useEvaluations } from "./home-evaluations";
import { type Show, moveLabel, place, scoreText, surname } from "./home-games";

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Reference databases index the first 40 half-moves of every game. */
const INDEXED = 40;

/** How long a position stays: longer when there is something to read. */
export const pause = (move: { comment: string; nags: readonly number[] } | undefined, last: boolean) =>
  last ? 7000 : move?.comment ? 4500 : move?.nags.length ? 2800 : 1500;

/** Statistics for every position of the game until it leaves the database. */
async function loadBook(show: Show, source: string, signal: AbortSignal): Promise<Explorer[]> {
  const book: Explorer[] = [];
  for (const fen of [show.tree.start, ...show.moves.map((m) => m.fen)].slice(0, INDEXED)) {
    const entry = await api.explorer(source, fen, {}, signal);
    if (!entry.total) break;
    book.push(entry);
  }
  return book;
}

export function Replay({ shows, first, source }: { shows: Show[]; first: number; source: Source | undefined }) {
  const { t } = useI18n();
  const [index, setIndex] = useState(first % shows.length);
  const show = shows[index] ?? (shows[0] as Show);
  const { tree, moves, row } = show;
  const [ply, setPly] = useState(() => (calm() ? show.key : 0));
  const [playing, setPlaying] = useState(() => !calm());

  const move = moves[ply - 1];
  const last = ply >= moves.length;
  const nextGame = useCallback(() => {
    const next = (index + 1) % shows.length;
    setIndex(next);
    setPly(playing ? 0 : (shows[next]?.key ?? 0));
  }, [index, playing, shows]);
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => (last ? nextGame() : setPly(ply + 1)), pause(move, last));
    return () => clearTimeout(timer);
  }, [playing, ply, move, last, nextGame]);

  const engine = useEngines().data?.find((e) => e.family === "stockfish");
  const scores = useEvaluations(engine?.id, tree.start, moves);
  const book = useRemote(source ? `${source.id} ${show.source} ${row.id}` : null, (signal) => loadBook(show, source?.id ?? "", signal));

  const jump = (to: number) => {
    setPlaying(false);
    setPly(Math.max(0, Math.min(moves.length, to)));
  };
  const site = place(header(tree, "Site"));

  return (
    <section aria-label={t("home.replay")} className="home-plate overflow-hidden rounded-xl bg-card text-card-foreground shadow-[0_18px_50px_#1a020566]">
      <Chessboard fen={move?.fen ?? tree.start} lastMove={move?.uci} interactive={false} />
      <div className="flex min-h-0 min-w-0">
        <ScoreBar score={scores[ply]} />
        <div className="home-data min-w-0 flex-1">
          <div className="flex h-full flex-col gap-3 p-4">
            <header>
              <p className="heading truncate" title={header(tree, "Event")}>
                {[site, row.date.slice(0, 4)].filter(Boolean).join(" · ") || row.event}
              </p>
              <h2 className="mt-1.5 font-display text-[clamp(22px,2cqw+14px,30px)] leading-[1.06] font-extrabold tracking-[-0.025em]">
                <Player name={row.white} white />
                <Player name={row.black} />
              </h2>
            </header>
            <div className="flex items-center gap-1">
              <p className="min-w-0 flex-1 truncate font-display text-xl font-bold">
                {move ? (
                  <>
                    <span className="text-muted-foreground">{moveLabel(ply)}</span>
                    <San san={move.san} />
                    {move.nags.map((n) => NAGS[n]).join("")}
                  </>
                ) : (
                  <span className="text-muted-foreground">{t("home.startPosition")}</span>
                )}
                {last && <span className="ml-2 text-muted-foreground">{scoreText(row.result)}</span>}
              </p>
              <Button size="icon" variant="ghost" aria-label={t("home.previousMove")} title={t("home.previousMove")} disabled={ply === 0} onClick={() => jump(ply - 1)}>
                <StepBack />
              </Button>
              <Button size="icon" aria-label={t(playing ? "home.pause" : "home.play")} title={t(playing ? "home.pause" : "home.play")} onClick={() => setPlaying(!playing)}>
                {playing ? <Pause /> : <Play />}
              </Button>
              <Button size="icon" variant="ghost" aria-label={t("home.nextMove")} title={t("home.nextMove")} disabled={last} onClick={() => jump(ply + 1)}>
                <StepForward />
              </Button>
              <Button size="icon" variant="ghost" aria-label={t("home.nextGame")} title={t("home.nextGame")} onClick={nextGame}>
                <SkipForward />
              </Button>
            </div>
            <Curve scores={scores} ply={ply} onChange={jump} label={move ? `${moveLabel(ply)}${move.san}` : t("home.startPosition")} />
            <Remark comment={move?.comment} fen={move?.fen ?? tree.start} score={scores[ply]} engine={engine?.name} />
            {source && <Book source={source} book={book.data} ply={ply} moves={moves} scores={scores} onJump={jump} loading={book.loading} />}
            <Button variant="default" size="large" className="mt-auto w-full shrink-0" onClick={() => analyseGame(show.source, row.id, ply)}>
              {t("home.analyseHere")}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

function Player({ name, white = false }: { name: string; white?: boolean }) {
  return (
    <span className="flex items-baseline gap-2">
      <span aria-hidden="true" className={cn("size-[0.42em] shrink-0 -translate-y-[0.1em] border border-foreground", !white && "bg-foreground", white && "bg-transparent")} />
      <span className={cn("line-clamp-2 min-w-0", name.length > 22 && "text-[0.72em] leading-tight")}>{surname(name)}</span>
    </span>
  );
}

const share = (score: Score | undefined) => (score ? whiteShare(score.cp, score.mate) : undefined);

function ScoreBar({ score }: { score: Score | undefined }) {
  const [held, setHeld] = useState(50);
  const now = share(score);
  useEffect(() => {
    if (now !== undefined) setHeld(now);
  }, [now]);
  return (
    <div aria-hidden="true" className="relative w-2.5 shrink-0 bg-(--loss)">
      <div className="absolute inset-x-0 bottom-0 bg-(--win) transition-[height] duration-250" style={{ height: `${held}%` }} />
    </div>
  );
}

/** The evaluation of the whole game. It is an invisible slider on top of a drawing, so it works with keys and pointer. */
function Curve({ scores, ply, onChange, label }: { scores: (Score | undefined)[]; ply: number; onChange: (ply: number) => void; label: string }) {
  const { t, num } = useI18n();
  const last = scores.length - 1;
  // The engine works from front to back; the curve ends where it is.
  const done = scores.includes(undefined) ? scores.indexOf(undefined) : scores.length;
  const area = useMemo(() => scores.slice(0, done).map((s, i) => `L${i} ${(100 - (share(s) ?? 50)).toFixed(1)}`).join(""), [scores, done]);
  const ready = scores.filter(Boolean).length;
  const score = scores[ply];
  const value = score ? formatScore(score) : "…";
  return (
    <div>
      <div className="relative h-[clamp(60px,15cqh,120px)] overflow-hidden rounded-md border border-border bg-selected has-focus-visible:ring-2 has-focus-visible:ring-ring">
        <svg aria-hidden="true" viewBox={`0 0 ${last} 100`} preserveAspectRatio="none" className="absolute inset-0 size-full">
          {done > 1 && <path d={`M0 0H${done - 1}V100H0Z`} fill="var(--loss)" />}
          {done > 1 && <path d={`M0 100${area}L${done - 1} 100Z`} fill="var(--cream)" />}
          <path d={`M0 50H${last}`} stroke="#a5797a" strokeWidth="1" vectorEffect="non-scaling-stroke" strokeDasharray="2 3" />
          <path d={`M${ply} 0V100`} stroke="#d99a1c" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
        <input
          type="range"
          min={0}
          max={last}
          value={ply}
          aria-label={t("home.curve")}
          aria-valuetext={`${label}, ${value}`}
          onChange={(e) => onChange(Number(e.target.value))}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
        />
      </div>
      <p className="mt-1.5 flex items-center gap-2 text-muted-foreground">
        <Chip kind="stockfish" />
        <span>{ready < scores.length ? t("home.evaluating", { done: num(ready), all: num(scores.length) }) : t("home.evaluation")}</span>
        <span className="ml-auto text-[15px] font-bold text-foreground">{score?.mate && !score.pv.length ? t("home.mate") : value}</span>
      </p>
    </div>
  );
}

/** The annotator's words, otherwise what Stockfish would play now. */
function Remark({ comment, fen, score, engine }: { comment: string | undefined; fen: string; score: Score | undefined; engine: string | undefined }) {
  const { t } = useI18n();
  if (comment) return <p className="line-clamp-2 h-9 shrink-0">{comment}</p>;
  const line = score?.pv.length ? describeLine(fen, score.pv, 5) : [];
  return (
    <p className="h-9 shrink-0 overflow-hidden">
      {line.length > 0 && <span className="block text-muted-foreground">{t("home.bestLine", { engine: engine ?? "Stockfish" })}</span>}
      <span className="block truncate font-medium">
        {line.map((m, i) => (
          <span key={i}>
            {m.label}
            <San san={m.san} />{" "}
          </span>
        ))}
      </span>
    </p>
  );
}

interface BookProps extends SheetProps {
  source: Source;
  book: Explorer[] | undefined;
  loading: boolean;
}

/** What others played here. Once the game has left the database, its own moves take the place. */
function Book({ source, book, loading, ...sheet }: BookProps) {
  const { ply, moves } = sheet;
  const played = moves[ply]?.san;
  const { t, num } = useI18n();
  const entry = book?.[ply];
  const left = book?.length ?? 0;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <p className="flex items-center gap-2 border-b border-border pb-1.5">
        <Chip kind={source.id} />
        <span className="truncate font-semibold">{source.name}</span>
        {entry && <span className="ml-auto text-muted-foreground">{entry.total === 1 ? t("home.reachedOnce") : t("home.reached", { count: num(entry.total) })}</span>}
      </p>
      {entry ? (
        <div className="min-h-0 flex-1">
        <ol className="-mx-1.5 overflow-hidden px-1.5" style={rows}>
          {entry.moves.slice(0, 12).map((m) => {
            const total = m.white + m.draws + m.black;
            return (
              <li key={m.uci} className={cn("-mx-1.5 grid h-6 grid-cols-[4.2em_4.6em_1fr] items-center gap-2 rounded-sm px-1.5", m.san === played && "bg-selected font-semibold")}>
                <span>
                  <San san={m.san} />
                </span>
                <span className="text-right">{num(total)}</span>
                <Results white={m.white} draws={m.draws} black={m.black} />
              </li>
            );
          })}
        </ol>
        </div>
      ) : (

        !loading && (
          <>
            {left > 0 && <p className="py-1.5 text-muted-foreground">{t("home.leftBook", { move: Math.max(1, Math.ceil(left / 2)), count: num(source.games) })}</p>}
            <div className="min-h-0 flex-1">
              <Sheet {...sheet} />
            </div>
          </>
        )
      )}
    </div>
  );
}

interface SheetProps {
  moves: readonly MoveNode[];
  scores: (Score | undefined)[];
  ply: number;
  onJump: (ply: number) => void;
}

/** Whole rows only, as many as the card has room for. */
const rows = { maxHeight: "round(down, 100%, 24px)" };

/** The moves of the game with the evaluation after each. The current one stays in view. */
function Sheet({ moves, scores, ply, onJump }: SheetProps) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (list.current) list.current.scrollTop = (Math.ceil(ply / 2) - 2) * 24;
  }, [ply]);
  return (
    <ol ref={list} className="-mx-1.5 overflow-y-auto [scrollbar-width:none] max-md:h-30" style={rows}>
      {Array.from({ length: Math.ceil(moves.length / 2) }, (_, pair) => {
        return (
          <li key={pair} className="grid h-6 grid-cols-[2.6em_1fr_1fr] items-center pl-1.5">
            <span className="text-muted-foreground">{pair + 1}.</span>
            {[pair * 2 + 1, pair * 2 + 2].map((at) => {
              const move = moves[at - 1];
              const score = scores[at];
              if (!move) return <span key={at} />;
              return (
                <button key={at} type="button" onClick={() => onJump(at)} aria-current={at === ply || undefined} className={cn("flex h-full cursor-pointer items-center justify-between gap-1 rounded-sm px-1.5 font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring", at === ply && "bg-selected font-bold")}>
                  <span>
                    <San san={move.san} />
                    {move.nags.map((n) => NAGS[n]).join("")}
                  </span>
                  <span className="text-[12px] font-normal text-muted-foreground">{score && score.pv.length > 0 && formatScore(score)}</span>
                </button>
              );
            })}
          </li>
        );
      })}
    </ol>
  );
}

function Results({ white, draws, black }: { white: number; draws: number; black: number }) {
  const { t, percent } = useI18n();
  const total = white + draws + black;
  const parts: [Key, number, string][] = [
    ["common.white", white, "bg-(--win)"],
    ["common.draw", draws, "bg-(--draw)"],
    ["common.black", black, "bg-(--loss)"],
  ];
  const text = parts.map(([label, n]) => `${t(label)} ${percent(n, total)} %`).join(", ");
  return (
    <span role="img" aria-label={text} title={text} className="flex h-3 overflow-hidden rounded-[3px] border border-border">
      {parts.map(([label, n, colour]) => (
        <span key={label} className={colour} style={{ width: `${(n / total) * 100}%` }} />
      ))}
    </span>
  );
}
