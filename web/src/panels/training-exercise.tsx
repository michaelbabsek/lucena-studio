import { ArrowRight, Check, ExternalLink, EyeOff, Lightbulb, RotateCcw, X } from "lucide-react";
import { useState } from "react";
import { fail, openPgn } from "@/lib/actions";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { describeLine, emptyTree } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/ui/button";
import { type BoardShape, Chessboard } from "@/ui/chessboard";
import { San } from "@/ui/san";
import { ScoreChip } from "@/ui/score";
import { PlayOn } from "./play-on";
import { type Exercise, type Judged, type Phase, type Score, type Theme, training } from "./training-api";
import { type Grade, type HintLevel, follow, gradeOf, moveName, scoreText } from "./training-logic";

interface Props {
  exercise: Exercise;
  /** The user's own mistake, or one from a demo game. */
  own: boolean;
  /** Exercises left for this session, including one that is not solved yet. */
  left: number;
  focus?: Phase | Theme;
  onFocusEnd: () => void;
  onAnswered: () => void;
  onNext: () => void;
  className?: string;
}

type Stage = { name: "solve" } | { name: "checking"; uci: string } | { name: "refuted"; uci: string; judged: Judged } | { name: "done"; answer?: Judged; grade: Grade; days: number | null };

const TOP_BOX = 6;

export function TrainingExercise({ exercise: e, own, left, focus, onFocusEnd, onAnswered, onNext, className }: Props) {
  const { t, date } = useI18n();
  const [stage, setStage] = useState<Stage>({ name: "solve" });
  const [wrong, setWrong] = useState(0);
  const [hint, setHint] = useState<HintLevel>(0);
  // After the solution: which line the board follows and how far.
  const [shown, setShown] = useState<{ line: string[]; count: number }>({ line: [], count: 0 });

  const white = e.fen.split(" ")[1] === "w";
  const played = moveName(e.fen, e.played);

  const finish = async (grade: Grade, answer?: Judged) => {
    setStage({ name: "done", answer, grade, days: null });
    setShown({ line: answer?.score.line ?? e.bestScore.line, count: 1 });
    try {
      const { days } = await training.review(e.id, grade);
      setStage((s) => (s.name === "done" ? { ...s, days } : s));
      onAnswered();
    } catch (error) {
      fail(error);
    }
  };

  const answer = async (uci: string) => {
    setStage({ name: "checking", uci });
    try {
      const judged = await training.answer(e.id, uci);
      if (judged.verdict === "best" || judged.verdict === "good") return await finish(gradeOf(wrong, hint, false), judged);
      // A move that beats the one from the game is on the right track and does not count as a wrong try.
      if (judged.verdict === "wrong") setWrong((n) => n + 1);
      setStage({ name: "refuted", uci, judged });
    } catch (error) {
      setStage({ name: "solve" });
      fail(error);
    }
  };

  /** Seen from the side that solves the exercise, which `openGame` does not offer. */
  const open = async () => {
    try {
      openPgn(await api.pgn("mine", e.game.id), { stored: e.game.id, ply: e.ply, flipped: !white });
    } catch (error) {
      fail(error);
    }
  };

  const hide = async () => {
    try {
      await training.hide(e.id);
      onAnswered();
      onNext();
    } catch (error) {
      fail(error);
    }
  };

  const board =
    stage.name === "done" ? follow(e.fen, shown.line, shown.count) : stage.name === "solve" ? { fen: e.fen, last: e.previous ?? undefined } : follow(e.fen, [stage.uci], 1);
  const shapes: BoardShape[] = [];
  const arrow = (uci: string, brush: string) => shapes.push({ from: uci.slice(0, 2), to: uci.slice(2, 4), brush });
  if (stage.name === "solve") {
    if (hint === 0) arrow(e.played, "var(--destructive)");
    if (hint === 1) shapes.push({ from: e.best.slice(0, 2), brush: "var(--good)" });
    if (hint === 2) arrow(e.best, "var(--good)");
  }
  if (stage.name === "refuted" && stage.judged.score.line[1]) arrow(stage.judged.score.line[1], "var(--destructive)");

  return (
    <div className={cn("min-h-0 flex-1 overflow-auto [container-type:size]", className)}>
      <div className="grid min-h-full content-start justify-items-center gap-3 p-3 @2xl:grid-cols-[auto_minmax(0,1fr)] @2xl:justify-items-stretch @2xl:gap-5 @2xl:p-4">
        <div className="w-[max(180px,min(100cqw-24px,100cqh-210px))] @2xl:w-[min(100cqh-32px,62cqw)]">
          <Chessboard fen={board.fen} lastMove={board.last} flipped={!white} color={white ? "white" : "black"} interactive={stage.name === "solve"} onMove={(uci) => void answer(uci)} shapes={shapes} />
        </div>
        <div className="flex w-full min-w-0 max-w-[520px] flex-col gap-3 @2xl:min-h-full">
          <div className="flex min-h-6 items-center gap-2 text-muted-foreground">
            <span>{t(left === 0 ? "training.doneTitle" : left === 1 ? "training.left.one" : "training.left.many", { count: left })}</span>
            {focus && (
              <Button size="small" onClick={onFocusEnd} title={t("training.focusEnd")}>
                {t(`training.group.${focus}`)}
                <X />
              </Button>
            )}
            <BoxMeter box={e.box} reviews={e.reviews} />
          </div>

          <div aria-live="polite" className="grid gap-1.5">
            {stage.name === "solve" || stage.name === "checking" ? (
              <>
                <Title>
                  {own ? t("training.youPlayed") : t("training.theyPlayed", { name: lastName(white ? e.game.white : e.game.black) })}{" "}
                  <span className="whitespace-nowrap">
                    {played.label}
                    <San san={played.san} />
                  </span>
                </Title>
                <p className="text-balance">
                  {stage.name === "checking" ? t("training.checking") : hint === 1 ? t("training.hintPiece") : hint === 2 ? t("training.hintMove") : t("training.findBetter", { side: t(white ? "common.white" : "common.black") })}
                </p>
                {e.times > 1 && <p className="text-muted-foreground">{t("training.times", { count: e.times })}</p>}
              </>
            ) : stage.name === "refuted" ? (
              <Refuted fen={e.fen} uci={stage.uci} judged={stage.judged} />
            ) : (
              <>
                <Title className="flex items-center gap-2">
                  {stage.grade !== "failed" && <Check className="size-5 text-good" aria-hidden="true" />}
                  {t(stage.answer ? (stage.answer.verdict === "good" ? "training.verdict.good" : "training.verdict.best") : "training.verdict.solution")}
                </Title>
                <p className="min-h-[18px] text-muted-foreground">{stage.days !== null && t(stage.days === 0 ? "training.again.today" : stage.days === 1 ? "training.again.one" : "training.again.many", { count: stage.days })}</p>
              </>
            )}
          </div>

          {stage.name === "done" && <Solution exercise={e} own={own} answer={stage.answer} shown={shown} onShow={setShown} />}

          <div className="flex flex-wrap gap-2">
            {stage.name === "done" ? (
              <Button key="next" variant="default" autoFocus onClick={onNext}>
                {t("training.next")}
                <ArrowRight />
              </Button>
            ) : stage.name === "refuted" ? (
              <Button key="retry" variant="default" autoFocus onClick={() => setStage({ name: "solve" })}>
                <RotateCcw />
                {t("training.retry")}
              </Button>
            ) : (
              <Button disabled={hint === 2 || stage.name === "checking"} onClick={() => setHint((h) => (h === 0 ? 1 : 2))}>
                <Lightbulb />
                {t(hint === 0 ? "training.hint" : "training.hintMore")}
              </Button>
            )}
            {stage.name !== "done" && (
              <Button variant="ghost" disabled={stage.name === "checking"} onClick={() => void finish("failed")}>
                {t("training.solve")}
              </Button>
            )}
            <PlayOn className="border-border text-card-foreground" fen={board.fen} line={() => ({ tree: emptyTree(board.fen), path: [] })} side={white ? "white" : "black"} />
          </div>

          <div className="mt-auto grid grid-cols-1 gap-1 border-t border-border pt-3 text-muted-foreground">
            <p className="flex min-w-0 items-baseline gap-2">
              <span className="min-w-0 truncate font-medium text-foreground" title={[`${e.game.white} – ${e.game.black}`, e.game.event].filter(Boolean).join(", ")}>
                {lastName(e.game.white)} – {lastName(e.game.black)}
              </span>
              <span className="ml-auto shrink-0">{date(e.game.date)}</span>
            </p>
            <div className="-ml-2 flex flex-wrap gap-1">
              <Button size="small" variant="ghost" onClick={() => void open()}>
                <ExternalLink />
                {t("training.openGame")}
              </Button>
              {stage.name === "done" && (
                <Button size="small" variant="ghost" title={t("training.hideHint")} onClick={() => void hide()}>
                  <EyeOff />
                  {t("training.hide")}
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const lastName = (name: string) => name.split(",")[0] ?? name;

function Title({ className, children }: { className?: string; children: React.ReactNode }) {
  return <h2 className={cn("font-display text-xl leading-tight font-extrabold tracking-tight text-balance @2xl:text-2xl", className)}>{children}</h2>;
}

function BoxMeter({ box, reviews }: { box: number; reviews: number }) {
  const { t } = useI18n();
  if (reviews === 0) return <span className="ml-auto rounded-[5px] bg-tag px-1.5 text-tag-foreground">{t("training.new")}</span>;
  const label = t("training.level", { box, top: TOP_BOX });
  return (
    <span className="ml-auto flex items-center gap-2" title={t("training.levelHint")}>
      {label}
      <span aria-hidden="true" className="flex gap-0.5">
        {Array.from({ length: TOP_BOX }, (_, i) => (
          <span key={i} className={cn("h-2.5 w-1.5 rounded-[1.5px]", i < box ? "bg-primary" : "bg-border")} />
        ))}
      </span>
    </span>
  );
}

function Refuted({ fen, uci, judged }: { fen: string; uci: string; judged: Judged }) {
  const { t } = useI18n();
  const move = moveName(fen, uci);
  const reply = judged.score.line[1] ? describeLine(fen, judged.score.line, 2)[1] : undefined;
  return (
    <>
      <Title>
        {move.label}
        <San san={move.san} /> {t(judged.verdict === "better" ? "training.verdict.better" : "training.verdict.wrong")}
      </Title>
      <p className="text-balance">
        {reply && (
          <>
            {t("training.reply")}{" "}
            <b className="font-semibold">
              <San san={reply.san} />
            </b>
            .{" "}
          </>
        )}
        <span className="text-muted-foreground">{t("training.scoreIs", { score: scoreText(judged.score) })}</span>
      </p>
    </>
  );
}

interface SolutionProps {
  exercise: Exercise;
  own: boolean;
  answer?: Judged;
  shown: { line: string[]; count: number };
  onShow: (shown: { line: string[]; count: number }) => void;
}

/** The moves side by side: what they are worth and how the game goes on. */
function Solution({ exercise: e, own, answer, shown, onShow }: SolutionProps) {
  const { t, num } = useI18n();
  const rows: { label: string; score: Score }[] = [
    { label: t("training.best"), score: e.bestScore },
    ...(answer?.verdict === "good" ? [{ label: t("training.yours"), score: answer.score }] : []),
    { label: t(own ? "training.inGame" : "training.inTheirGame"), score: e.playedScore },
  ];
  return (
    <div className="grid gap-3">
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b border-border text-left [&>th]:pb-1">
            <th className="heading">{t("training.move")}</th>
            <th className="heading text-right">{t("training.evaluation")}</th>
            <th className="heading w-[38%] pl-4" title={t("training.expectedHint")}>
              {t("training.expected")}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ label, score }) => {
            const uci = score.line[0] ?? "";
            const { label: number, san } = moveName(e.fen, uci);
            const active = shown.line[0] === uci;
            return (
              <tr key={label} className={cn("border-b border-border", active && "bg-selected")}>
                <td className="p-0">
                  <button type="button" aria-pressed={active} onClick={() => onShow({ line: score.line, count: 1 })} className="grid w-full cursor-pointer rounded-sm px-1.5 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <b className="font-semibold">
                      {number}
                      <San san={san} />
                    </b>
                    <span className="text-muted-foreground">{label}</span>
                  </button>
                </td>
                <td className="text-right font-semibold"><ScoreChip value={score} /></td>
                <td className="pr-1.5 pl-4">
                  <span className="flex items-center gap-2">
                    <span aria-hidden="true" className="h-2 flex-1 overflow-hidden rounded-[2px] bg-border">
                      <span className="block h-full rounded-r-[2px] bg-primary" style={{ width: `${score.win}%` }} />
                    </span>
                    <span className="w-9 text-right">{num(Math.round(score.win))} %</span>
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="leading-6">
        {describeLine(e.fen, shown.line, 8).map((m, i) => (
          <span key={i}>
            <button
              type="button"
              aria-current={shown.count === i + 1}
              onClick={() => onShow({ ...shown, count: i + 1 })}
              className={cn("cursor-pointer rounded-sm px-1 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring", shown.count === i + 1 && "bg-primary text-primary-foreground hover:bg-primary")}
            >
              {m.label}
              <San san={m.san} />
            </button>{" "}
          </span>
        ))}
      </p>
      <p className="text-muted-foreground">
        {t(`training.group.${e.phase}`)}
        {e.theme !== "other" && ` · ${t(`training.group.${e.theme}`)}`}
      </p>
    </div>
  );
}
