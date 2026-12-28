// What the search through a repertoire or a game has found: progress, rows, and one find with the board.
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Fragment, type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef } from "react";
import { addLine } from "@/lib/book";
import { cn } from "@/lib/cn";
import { START_FEN, emptyTree } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { useBoard } from "@/lib/state";
import { Button } from "@/ui/button";
import { San } from "@/ui/san";
import { useOpening } from "./board-info";
import { Line } from "./line";
import { type BookSearch, type Decision, type Idea, keyOfIdea } from "./pitfalls-book-logic";
import { labelled, placeOf, progress, quietFrom } from "./pitfalls-logic";
import { Figure, MoveText, Moves, QuietHeading, Replies, pawns, share, signed } from "./pitfalls-parts";
import { turnOf } from "./report-score";

export interface Find {
  key: string;
  decision: Decision;
  idea: Idea;
}

export const findsOf = (search: BookSearch | null): Find[] =>
  (search?.ideas ?? []).flatMap((idea) => {
    const decision = search?.decisions[idea.at];
    return decision ? [{ key: keyOfIdea(decision, idea), decision, idea }] : [];
  });

/** Half moves before the first one, for the numbers of a game that begins later. */
const firstPly = ({ start }: Decision) => (start ? (Number(start.split(" ")[5] ?? 1) - 1) * 2 + (turnOf(start) === "black" ? 1 : 0) : 0);

export function Progress({ search, running, error, changed }: { search: BookSearch; running: boolean; error: string | null; changed: boolean }) {
  const { t, num } = useI18n();
  const time = `${Math.floor(search.seconds / 60)}:${String(Math.floor(search.seconds % 60)).padStart(2, "0")}`;
  return (
    <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-border bg-muted/60 px-2.5 py-1 tabular-nums">
      <span role="progressbar" aria-label={t("pitfallsBook.progress")} aria-valuemin={0} aria-valuemax={search.total} aria-valuenow={search.checked} className="h-1.5 min-w-10 flex-1 overflow-hidden rounded-full bg-border">
        <span className="block h-full bg-primary" style={{ width: `${(100 * search.checked) / (search.total || 1)}%` }} />
      </span>
      <span>{t("pitfallsBook.checked", { checked: num(search.checked), total: num(search.total) })}</span>
      <span className="text-muted-foreground">
        {t(running ? "pitfalls.running" : search.done ? "pitfalls.finished" : "pitfalls.paused")} · {time}
      </span>
      {changed && <span className="text-muted-foreground">{t("pitfalls.oldSettings")}</span>}
      {error && (
        <span role="alert" className="w-full text-destructive">
          {t("common.failed", { reason: error })}
        </span>
      )}
    </div>
  );
}

function Figures({ idea, game, className }: { idea: Idea; game?: boolean; className?: string }) {
  const { t, num, language } = useI18n();
  return (
    <span className={className}>
      <Figure shown label={t("pitfallsBook.cost")} hint={t(game ? "pitfallsGame.costHint" : "pitfallsBook.costHint")}>
        {pawns(Math.round(idea.cost / 10) * 10 || 0, language)}
      </Figure>
      <Figure shown label={t("pitfallsBook.better")} hint={t(game ? "pitfallsGame.betterHint" : "pitfallsBook.betterHint")} className="font-semibold">
        {t("pitfalls.percent", { percent: signed(idea.better, language) })}
      </Figure>
      {!game && (
        <Figure shown label={t("pitfallsBook.reach")} hint={t("pitfallsBook.reachHint")}>
          {t("pitfalls.percent", { percent: share(idea.reach, num) })}
        </Figure>
      )}
    </span>
  );
}

/** `game`: the finds belong to a game that was played, and not to a repertoire. */
function FindRow({ find: { decision, idea }, game, action, onOpen }: { find: Find; game?: boolean; action?: ReactNode; onOpen: () => void }) {
  return (
    <li data-row className="flex items-center border-b border-border pr-1.5 hover:bg-muted/60">
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={onOpen} className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-x-4 gap-y-0.5 px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
        <span className="min-w-0 flex-[1_1_11rem]">
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            <MoveText fen={decision.fen} ucis={[idea.played.uci]} />
            <ArrowRight aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
            <strong className="font-semibold">
              <MoveText fen={decision.fen} ucis={idea.moves.slice(0, 1).map((m) => m.uci)} />
            </strong>
          </span>
          {decision.line.length > 0 && (
            <span className="block truncate text-[11px] leading-4 text-muted-foreground">
              <Line moves={decision.line} start={firstPly(decision)} tail={8} />
            </span>
          )}
        </span>
        <Figures idea={idea} game={game} className={cn("grid gap-x-3", game ? "flex-[1_1_10rem] grid-cols-2" : "flex-[1_1_15rem] grid-cols-[1fr_1.2fr_1.2fr]")} />
      </button>
      {action}
    </li>
  );
}

/** The finds, and below a heading what only fills up the list. */
export function FindList({ finds, game, className, action, onOpen }: { finds: Find[]; game?: boolean; className?: string; action?: (find: Find) => ReactNode; onOpen: (find: Find) => void }) {
  const { t } = useI18n();
  const quiet = quietFrom(finds.map((f) => f.idea));
  return (
    <ol aria-label={t("pitfallsBook.ideas")} className={className}>
      {finds.map((find, i) => (
        <Fragment key={find.key}>
          {i === quiet && <QuietHeading>{t("pitfallsBook.quiet")}</QuietHeading>}
          <FindRow game={game} find={find} action={action?.(find)} onOpen={() => onOpen(find)} />
        </Fragment>
      ))}
    </ol>
  );
}

/** One find: both moves side by side, and what opponents answer to the alternative, together with the board. */
export function Detail({ find: { decision, idea }, game, action, board: number, onGo, onBack }: { find: Find; game?: boolean; action?: ReactNode; board: number; onGo: (decision: Decision, ucis: string[]) => void; onBack: () => void }) {
  const { t, num } = useI18n();
  const board = useBoard(number);
  const ucis = idea.moves.map((m) => m.uci);
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => frame.current?.focus({ preventScroll: true }), []);
  const place = useMemo(() => ({ start: decision.start ?? START_FEN, moves: decision.line.map((n) => n.uci), fen: decision.fen }), [decision]);
  const way = useMemo(() => ({ tree: addLine(emptyTree(decision.start), decision.line).tree, path: decision.line.map(() => 0) }), [decision]);
  const opening = useOpening(way.tree, way.path);

  // The board leads. If it shows something else, the place where it was last stays.
  const seen = progress(place, ucis, placeOf(board.tree, board.path));
  const last = useRef(0);
  if (seen) last.current = seen.at;
  const at = last.current;
  const old = seen?.at === 0 && seen.reply === idea.played.uci;
  const step = idea.steps.findLast((s) => s.at <= at) ?? idea.steps[0];
  const before = ucis.slice(0, step?.at ?? 0);
  const current = step && (seen?.reply && seen.at === step.at ? seen.reply : at > step.at ? ucis[step.at] : undefined);

  const to = (ply: number) => onGo(decision, ucis.slice(0, Math.max(0, Math.min(ucis.length, ply))));
  const keys = (e: KeyboardEvent) => {
    const run = { ArrowLeft: () => to(seen?.reply ? at : at - 1), ArrowRight: () => to(at + 1), ArrowUp: () => to(0), ArrowDown: () => to(ucis.length), Escape: onBack }[e.key];
    if (!run || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    run();
  };
  const card = "grid min-w-0 content-start gap-0.5 rounded-md border px-2.5 py-1.5";
  return (
    <div
      ref={frame}
      tabIndex={-1}
      role="group"
      aria-label={t("pitfalls.col.line")}
      className="flex min-h-48 flex-1 flex-col outline-none"
      onKeyDown={keys}
      onClick={(e) => {
        const moves = (e.target as Element).closest<HTMLElement>("[data-moves]")?.dataset.moves;
        if (moves) onGo(decision, moves.split(" "));
      }}
    >
      <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-1.5 py-1">
        <Button size="icon" variant="ghost" aria-label={t("pitfallsBook.back")} title={`${t("pitfallsBook.back")} (Esc)`} onClick={onBack}>
          <ArrowLeft />
        </Button>
        <button
          type="button"
          title={opening ? `${opening.eco} ${opening.name}` : undefined}
          className="min-w-0 flex-1 cursor-pointer truncate rounded-sm text-left leading-4 outline-none hover:bg-selected focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => to(0)}
        >
          <span className="block truncate">{decision.line.length ? <Line moves={decision.line} start={firstPly(decision)} tail={12} /> : t("pitfalls.fromStart")}</span>
          {opening && <span className="block truncate text-[11px] text-muted-foreground">{opening.name}</span>}
        </button>
        {action}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid grid-cols-2 gap-2 px-2.5 pt-2">
          <section aria-label={t(game ? "pitfallsGame.yours" : "pitfallsBook.yours")} className={cn(card, old ? "border-primary" : "border-border")}>
            <h4 className="text-[11px] text-muted-foreground">{t(game ? "pitfallsGame.yours" : "pitfallsBook.yours")}</h4>
            <span className="-ml-[3px]">
              <Moves fen={decision.fen} ucis={[idea.played.uci]} strong current={old ? 1 : undefined} />
            </span>
          </section>
          <section aria-label={t("pitfallsBook.alternative")} className={cn(card, at > 0 && seen ? "border-primary" : "border-border")}>
            <h4 className="text-[11px] text-muted-foreground">{t("pitfallsBook.alternative")}</h4>
            <span className="-ml-[3px]">
              <Moves fen={decision.fen} ucis={ucis.slice(0, 1)} strong current={seen && !seen.reply ? at : undefined} />
            </span>
          </section>
        </div>
        <Figures idea={idea} game={game} className="flex flex-wrap gap-x-4 gap-y-0.5 px-2.5 py-2" />
        {ucis.length > 1 && (
          <p className="border-t border-border px-1.5 py-1.5 leading-5">
            <Moves fen={decision.fen} ucis={ucis} current={seen && !seen.reply ? at : undefined} />
          </p>
        )}
        {step && (
          <div className="border-t border-border">
            <h4 className="flex items-baseline gap-x-3 px-2.5 pt-1.5 pb-0.5">
              <span className="font-semibold">
                {t("pitfalls.after")} <LastMove fen={decision.fen} ucis={before} />
              </span>
              <Figure shown label={t("pitfalls.mistakes")}>
                {t("pitfalls.percent", { percent: num(Math.round(step.mistake)) })}
              </Figure>
            </h4>
            <Replies fen={decision.fen} before={before} replies={step.replies} next={ucis[step.at]} current={current} />
          </div>
        )}
      </div>
    </div>
  );
}

function LastMove({ fen, ucis }: { fen: string; ucis: string[] }) {
  const last = ucis.length ? labelled(fen, ucis, ucis.length - 1)[0] : undefined;
  return (
    last && (
      <>
        {last.label}
        <San san={last.san} />
      </>
    )
  );
}
