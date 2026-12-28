import { Check, CornerUpLeft, Flag, Lightbulb, RotateCcw, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useEngines } from "@/lib/data";
import { type Line, useEngine } from "@/lib/engine";
import { START_FEN, boardInfo, describeLine, fenAt, nodeAt, nodesAlong } from "@/lib/game";
import { type Key, useI18n } from "@/lib/i18n";
import { type Board, boards, openDialog, useBoard } from "@/lib/state";
import { nameWith } from "@/lib/strength";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { San } from "@/ui/san";
import { openPanel, useBoardNumber } from "@/workspace/dock";
import { type Session, type Side, goalFrom, isMating, look, other, pickHuman, pickLine, scoreFor, spoiled, succeeded, thinkingTime, turnOf } from "./play-rules";
import { LiveClock } from "./clock";
import { followBoard, goOn, markHelped, markSlip, moveNumber, pauseClock, plies, reply, resign, runClock, setGoal, showTip, takeBack, timeLeft } from "./play-session";
import { movesTo, outcomeOf } from "./engine-logic";
import { Footer } from "./shared";

/** Deep enough to judge a theoretical endgame. */
const REFEREE = { depth: 24, enough: 14, patience: 2500 };

/** Without a clock an engine that calculates thinks at every move as if it had this left, which makes a few seconds. */
const UNHURRIED = { white: 10_000, black: 10_000, increment: 2000 };
/** It would spend a sixth of its time on every early move. Told only a part of it, it keeps a pace that people like. */
const PART = 1 / 5;
/** Until its move is on the board some of its time has gone. */
const OVERHEAD = 500;
/** So many half-moves it varies among good moves, to not open the same way every time. */
const VARIED = 10;

const HINT_DEPTH = 16;
const AFTERWARDS_DEPTH = 20;

/** Lets the opponent answer on the board and guards the goal of an exercise. */
function useOpponent(number: number, session: Session, board: Board) {
  const view = look(session, board);
  const tipFen = view.at === "gone" ? session.start : fenAt(board.tree, view.tip);
  const school = session.kind === "endgame";
  const mover = turnOf(tipFen);
  /** The other of two engines, while it is its turn. */
  const rival = mover === session.side ? session.rival : undefined;
  const theirs = !session.over && !session.slip && (!!session.rival || mover !== session.side);

  useEffect(() => followBoard(number), [number, session, board]);

  // Only engines that imitate people have a strength to choose. The others calculate and need time.
  const timed = !school && (rival ?? session).elo === undefined;
  const { clock } = session;
  const left = (ms: number) => Math.round(Math.max(50, (ms - OVERHEAD) * PART));
  const request = {
    fen: tipFen,
    start: session.start === START_FEN ? undefined : session.start,
    moves: session.moves,
    lines: timed && session.moves.length < VARIED ? 4 : 1,
    threads: 2,
    depth: school ? REFEREE.depth : undefined,
    clock: timed ? (clock ? { ...clock, white: left(clock.white), black: left(clock.black) } : UNHURRIED) : undefined,
    elo: (rival ?? session).elo,
  };
  const running = !session.over && view.at !== "gone";
  const first = useEngine(session.engine, running, rival || (timed && !theirs) ? null : request);
  const second = useEngine(session.rival?.engine, running, rival ? request : null);
  const { analysis } = rival ? second : first;
  const error = first.error ?? second.error;
  const restart = () => {
    if (first.error) first.restart();
    if (second.error) second.restart();
  };

  // A long search is cut short: the reply should not take longer than a person's.
  const [late, setLate] = useState("");
  const since = useRef(0);
  useEffect(() => {
    since.current = performance.now();
    const timer = setTimeout(() => setLate(tipFen), REFEREE.patience);
    return () => clearTimeout(timer);
  }, [tipFen]);
  const line = analysis.fen === tipFen ? analysis.lines[0] : undefined;
  // Results of an earlier visit may stem from a search that was broken off, so only the depth counts.
  const wanted = late === tipFen ? REFEREE.enough : REFEREE.depth;
  const ready = analysis.fen === tipFen && (timed ? !!analysis.done : analysis.chances.length > 0 || (!!line && line.depth >= wanted));

  const latest = useRef(analysis);
  latest.current = analysis;
  useEffect(() => {
    if (!ready || session.over || session.slip || (view.at !== "tip" && !(session.rival && view.at === "away"))) return;
    const { lines, chances } = latest.current;
    const score = lines[0] ? scoreFor(session.side, lines[0]) : undefined;
    if (school && session.goal === undefined && score !== undefined) return setGoal(number, goalFrom(score));
    if (!theirs) return;
    const uci = school ? lines[0]?.pv[0] : chances.length ? pickHuman(chances) : pickLine(lines, mover);
    if (!uci) return;
    const guarded = school && !session.given && session.moves.length > session.from && score !== undefined;
    const safe = isMating(tipFen, session.side) && !describeLine(tipFen, [uci])[0]?.san.includes("x");
    if (guarded && !safe && spoiled(session.goal, score)) return markSlip(number);
    const last = session.moves.at(-1);
    // Who calculates has thought already, Maia knows its move at once.
    const wait = timed ? 300 : thinkingTime({
      legal: [...boardInfo(tipFen).dests.values()].flat().length,
      recapture: !!last && last.slice(2, 4) === uci.slice(2, 4),
      ply: session.moves.length,
      remaining: session.clock && timeLeft(number, mover),
    });
    const timer = setTimeout(() => reply(number, tipFen, uci), Math.max(150, wait - (performance.now() - since.current)));
    return () => clearTimeout(timer);
  }, [number, ready, theirs, view.at, tipFen, session, school, timed, mover]);

  return { view, tipFen, theirs, line: ready ? line : undefined, error, retry: restart };
}

/** Best move on demand. The referee of an exercise knows it already. */
function useHint(panel: string, number: number, session: Session, fen: string, known: Line | undefined, possible: boolean) {
  const [wanted, setWanted] = useState("");
  const asked = possible && wanted === fen;
  const own = session.kind === "game";
  const { analysis, error } = useEngine("stockfish", own && asked, {
    fen,
    start: session.start === START_FEN ? undefined : session.start,
    moves: session.moves,
    lines: 1,
    threads: 2,
    depth: HINT_DEPTH,
  });
  const found = analysis.fen === fen ? analysis.lines[0] : undefined;
  const line = !own ? known : found && found.depth >= HINT_DEPTH ? found : undefined;
  const uci = asked ? line?.pv[0] : undefined;
  useEffect(() => {
    if (!uci) return;
    // Only the move that was asked for: how the game stands is not told before it is over.
    boards.hint(number, panel, { fen, uci, family: "stockfish", cp: null, mate: null });
    return () => boards.hint(number, panel, null);
  }, [number, panel, fen, uci]);
  return {
    asked,
    san: uci ? describeLine(fen, [uci])[0]?.san : undefined,
    error: asked ? error : null,
    ask: () => {
      setWanted(fen);
      markHelped(number);
    },
  };
}

/** During the game nothing helps. Afterwards the bar shows an evaluation of every position the user goes to. */
function useAfterwards(panel: string, number: number, session: Session, board: Board) {
  const fen = fenAt(board.tree, board.path);
  const over = !!session.over;
  const { start } = board.tree;
  const request = over && !outcomeOf(fen) ? { fen, start: start === START_FEN ? undefined : start, moves: movesTo(board.tree, board.path), lines: 1, threads: 2, depth: AFTERWARDS_DEPTH } : null;
  const { analysis } = useEngine("stockfish", over, request);
  const line = over && analysis.fen === fen ? analysis.lines[0] : undefined;
  const uci = line?.pv[0];
  const name = `${panel} afterwards`;
  useEffect(() => {
    if (uci) boards.hint(number, name, { fen, uci, family: "stockfish", cp: line?.cp ?? null, mate: line?.mate ?? null, quiet: true });
  }, [number, name, fen, uci, line?.cp, line?.mate]);
  useEffect(() => () => boards.hint(number, name, null), [number, name]);
}

export interface MatchProps {
  panel: string;
  number: number;
  session: Session;
  title: string;
  idea?: string;
  onAgain: (switchSides: boolean) => void;
  onNext?: () => void;
  onLeave: () => void;
}

export function Match({ panel, number, session, title, idea, onAgain, onNext, onLeave }: MatchProps) {
  const { t } = useI18n();
  const label = useBoardNumber(number);
  const board = useBoard(number);
  const engines = useEngines().data;
  const { view, tipFen, theirs, line, error, retry } = useOpponent(number, session, board);
  const myTurn = !session.over && !session.slip && !theirs;
  const hint = useHint(panel, number, session, tipFen, line, myTurn);
  useAfterwards(panel, number, session, board);
  const [resigning, setResigning] = useState(false);

  useEffect(() => {
    runClock(number);
    return () => pauseClock(number);
  }, [number]);

  const opponent = engines?.find((e) => e.id === session.engine);
  const name = opponent ? nameWith(opponent, session.elo) : session.engine;
  const { rival } = session;
  const partner = rival && engines?.find((e) => e.id === rival.engine);
  const me = rival ? (partner ? nameWith(partner, rival.elo) : rival.engine) : t("play.you");
  const thinker = rival && turnOf(tipFen) === session.side ? me : name;
  const nodes = useMemo(() => (view.at === "gone" ? [] : nodesAlong(board.tree, view.tip)), [board.tree, view.at, session.moves]);
  const last = nodes.at(-1);
  const away = view.at === "away" && !session.over;
  const school = session.kind === "endgame";
  const back = plies(session, tipFen);

  return (
    <>
      {school && (
        <header className="grid gap-1 border-b border-border px-3 py-2.5">
          <div className="flex items-start justify-between gap-2">
            <h2 className="font-display text-[15px] leading-5 font-semibold">{title}</h2>
            {(session.goal === "win" || session.goal === "draw") && <GoalTag goal={session.goal} />}
          </div>
          {idea && <p className="max-w-[62ch] text-pretty text-muted-foreground">{idea}</p>}
        </header>
      )}
      <div className="flex min-h-0 flex-1 flex-col">
        <Player side={other(session.side)} name={name} chip={opponent?.family} number={number} session={session} active={theirs && turnOf(tipFen) !== session.side} />
        <section aria-live="polite" className="grid content-start gap-2 border-y border-border px-3 py-3">
          {error ? (
            <Notice title={t("play.engineFailed")} text={error}>
              <Button onClick={retry}>{t("common.retry")}</Button>
            </Notice>
          ) : session.over ? (
            <Finished number={number} session={session} names={{ [session.side]: me, [other(session.side)]: name }} onAgain={onAgain} onNext={onNext} onLeave={onLeave} canTakeBack={!rival && !!back && !succeeded(session) && !["resigned", "time"].includes(session.over.reason)} />
          ) : session.slip ? (
            <Slip number={number} session={session} fen={tipFen} line={line} />
          ) : away && !rival ? (
            <Notice title={t("play.away")} text={theirs ? t("play.awayTheirs") : t("play.awayMine")}>
              <Button onClick={() => showTip(number)}>{t("play.showTip")}</Button>
            </Notice>
          ) : (
            <div>
              <p className="font-display text-lg leading-6 font-semibold">{theirs ? t("play.thinking", { name: thinker }) : t("play.yourMove")}</p>
              <p className="text-muted-foreground">
                {hint.asked ? (
                  hint.error ? (
                    t("common.failed", { reason: hint.error })
                  ) : hint.san ? (
                    <Text id="play.hintIs" san={hint.san} />
                  ) : (
                    t("play.hintSearch")
                  )
                ) : last && myTurn && nodes.length > session.from ? (
                  <Text id="play.lastMove" vars={{ name }} san={numbered(last.fen, last.san)} />
                ) : theirs ? (
                  t(rival ? "play.watching" : "play.theyMove")
                ) : (
                  t("play.moveOnBoard", { number: label })
                )}
              </p>
            </div>
          )}
        </section>
        <Moves number={number} session={session} board={board} nodes={nodes} />
        <Player side={session.side} name={me} chip={partner?.family} number={number} session={session} active={rival ? theirs && turnOf(tipFen) === session.side : myTurn} />
      </div>
      {!session.over && !session.slip && (
        <Footer className="flex-wrap">
          {rival ? (
            <>
              <Button size="small" disabled={!away} onClick={() => showTip(number)}>
                {t("play.showTip")}
              </Button>
              <Button size="small" variant="ghost" className="ml-auto" onClick={onLeave}>
                <X aria-hidden="true" />
                {t("play.stop")}
              </Button>
            </>
          ) : resigning ? (
            <>
              <span className="mr-auto text-foreground">{t("play.resignAsk")}</span>
              <Button size="small" variant="destructive" onClick={() => resign(number)}>
                {t("play.resign")}
              </Button>
              <Button size="small" autoFocus onClick={() => setResigning(false)}>
                {t("play.playOn")}
              </Button>
            </>
          ) : (
            <>
              <Button size="small" disabled={!back || view.at === "gone"} onClick={() => takeBack(number)}>
                <CornerUpLeft aria-hidden="true" />
                {t("play.takeBack")}
              </Button>
              <Button size="small" disabled={!myTurn || away} aria-pressed={hint.asked} onClick={hint.ask}>
                <Lightbulb aria-hidden="true" />
                {t("play.hint")}
              </Button>
              <Button size="small" variant="ghost" className="ml-auto" onClick={() => (school || nodes.length === session.from ? onLeave() : setResigning(true))}>
                {school || nodes.length === session.from ? <X aria-hidden="true" /> : <Flag aria-hidden="true" />}
                {school || nodes.length === session.from ? t("play.stop") : t("play.resign")}
              </Button>
            </>
          )}
        </Footer>
      )}
    </>
  );
}

const numbered = (fen: string, san: string) => `${moveNumber(fen)}${turnOf(fen) === "white" ? "…" : "."}${san}`;

/** A sentence with a move in it: the move keeps its figurines. */
function Text({ id, san, vars }: { id: Key; san: string; vars?: Record<string, string | number> }) {
  const { t } = useI18n();
  const [before, after] = t(id, { ...vars, move: "\u0000" }).split("\u0000");
  return (
    <>
      {before}
      <b className="font-semibold whitespace-nowrap text-foreground">
        <San san={san} />
      </b>
      {after}
    </>
  );
}

function Notice({ title, text, children }: { title: string; text: ReactNode; children?: ReactNode }) {
  return (
    <>
      <div>
        <p className="font-display text-lg leading-6 font-semibold">{title}</p>
        <p className="max-w-[60ch] text-pretty text-muted-foreground">{text}</p>
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </>
  );
}

export function GoalTag({ goal, className }: { goal: "win" | "draw"; className?: string }) {
  const { t } = useI18n();
  return <span className={cn("shrink-0 rounded-sm bg-tag px-1.5 text-[11px] leading-[18px] font-semibold whitespace-nowrap text-tag-foreground", className)}>{t(`play.goal.${goal}`)}</span>;
}

function Slip({ number, session, fen, line }: { number: number; session: Session; fen: string; line: Line | undefined }) {
  const { t } = useI18n();
  const slip = session.slip;
  if (!slip) return null;
  const win = session.goal === "win";
  const answer = line?.pv[0] && describeLine(fen, [line.pv[0]])[0];
  const move = `${slip.number}${session.side === "white" ? "." : "…"}${slip.san}?`;
  return (
    <Notice
      title={win ? t("play.slipWin") : t("play.slipDraw")}
      text={
        <>
          {session.moves.length - session.from > 2 && `${t(win ? "play.untilWin" : "play.untilDraw", { move: slip.number })} `}
          <Text id={win ? "play.slipWinMove" : "play.slipDrawMove"} san={move} />
          {answer && (
            <>
              {" "}
              <Text id={win ? "play.answerDraws" : "play.answerWins"} san={`${answer.label}${answer.san}`} />
            </>
          )}
        </>
      }
    >
      <Button variant="default" autoFocus onClick={() => takeBack(number)}>
        <CornerUpLeft aria-hidden="true" />
        {t("play.backToIt")}
      </Button>
      <Button onClick={() => goOn(number)}>{t("play.goOn")}</Button>
    </Notice>
  );
}

function Finished({ number, session, names, canTakeBack, onAgain, onNext, onLeave }: { number: number; session: Session; names: Partial<Record<Side, string>>; canTakeBack: boolean } & Pick<MatchProps, "onAgain" | "onNext" | "onLeave">) {
  const { t } = useI18n();
  const { over } = session;
  if (!over) return null;
  const draw = over.result === "1/2-1/2";
  const won = !draw && (over.result === "1-0") === (session.side === "white");
  const school = session.kind === "endgame";
  const solved = succeeded(session);
  const headline = school && session.goal !== "none" ? (solved ? "play.solved" : "play.notSolved") : draw ? "play.drawn" : won ? "play.won" : "play.lost";
  return (
    <>
      <div className="flex items-start gap-3">
        <span className="rounded-md bg-primary px-2 font-display text-xl leading-8 font-semibold whitespace-nowrap text-primary-foreground">{over.result.replaceAll("1/2", "½").replace("-", "–")}</span>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 font-display text-lg leading-6 font-semibold">
            {session.rival && !draw ? t("play.wins", { name: names[over.result === "1-0" ? "white" : "black"] ?? "" }) : t(headline)}
            {solved && <Check aria-hidden="true" className="size-4 text-good" />}
          </p>
          <p className="text-pretty text-muted-foreground">
            {t(`play.reason.${over.reason}`)}
            {solved && session.slips > 0 && ` ${t(session.slips === 1 ? "play.oneSlip" : "play.manySlips", { count: session.slips })}`}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {school ? (
          <>
            {solved && onNext && (
              <Button variant="default" onClick={onNext}>
                {t("play.next")}
              </Button>
            )}
            <Button variant={solved ? "outline" : "default"} onClick={() => onAgain(false)}>
              <RotateCcw aria-hidden="true" />
              {t("play.again")}
            </Button>
          </>
        ) : (
          <>
            <Button variant="default" onClick={() => openPanel("report", { board: number })}>
              {t("play.report")}
            </Button>
            <Button onClick={() => openDialog({ type: "save", board: number })}>{t("common.save")}</Button>
            <Button onClick={() => onAgain(true)}>{t("play.rematch")}</Button>
          </>
        )}
        {canTakeBack && <Button onClick={() => takeBack(number)}>{t("play.takeBack")}</Button>}
        <Button variant="ghost" onClick={onLeave}>
          {t(school ? "play.toSchool" : "play.newGame")}
        </Button>
      </div>
    </>
  );
}

function Player({ side, name, chip, number, session, active }: { side: Side; name: string; chip?: string; number: number; session: Session; active: boolean }) {
  const { t } = useI18n();
  return (
    <div className={cn("flex h-10 shrink-0 items-center gap-2 px-3", active && "bg-selected")}>
      <span aria-hidden="true" className="size-3 shrink-0 rounded-full border border-muted-foreground" style={{ background: side === "white" ? "var(--win)" : "var(--loss)" }} />
      <span className="truncate font-semibold">{name}</span>
      {chip && <Chip kind={chip} />}
      <span className="truncate text-muted-foreground">
        {t(`common.${side}`)}
      </span>
      {session.clock ? <LiveClock number={number} side={side} active={active && !session.over} className="ml-auto" /> : active && <span className="ml-auto text-muted-foreground">{t("play.toMove")}</span>}
    </div>
  );
}

/** Short list of the moves played, two columns like a score sheet. */
function Moves({ number, session, board, nodes }: { number: number; session: Session; board: Board; nodes: ReturnType<typeof nodesAlong> }) {
  const { t } = useI18n();
  const list = useRef<HTMLDivElement>(null);
  const played = nodes.slice(session.from);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [played.length]);
  if (!played.length) return <div className="min-h-0 flex-1" />;
  const view = look(session, board);
  const tip = view.at === "gone" ? [] : view.tip;
  const shown = nodeAt(board.tree, board.path);
  const cells = played.map((node, i) => ({ node, path: tip.slice(0, session.from + i + 1) }));
  const blackFirst = turnOf(played[0]?.fen ?? "") === "white";
  const rows: { number: number; cells: (typeof cells[number] | undefined)[] }[] = [];
  for (let i = blackFirst ? -1 : 0; i < cells.length; i += 2) rows.push({ number: moveNumber((cells[i] ?? cells[i + 1])?.node.fen ?? ""), cells: [cells[i], cells[i + 1]] });
  return (
    <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
      <ol aria-label={t("play.moves")} className="grid max-w-72 grid-cols-[2.25rem_1fr_1fr] gap-y-px">
        {rows.map((row) => (
          <li key={row.number} className="contents">
            <span className="self-center text-muted-foreground">{row.number}.</span>
            {row.cells.map((cell, i) =>
              cell ? (
                <button
                  key={cell.path.length}
                  type="button"
                  aria-current={cell.node === shown || undefined}
                  className="h-6 cursor-pointer rounded-sm px-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-[current=true]:bg-primary aria-[current=true]:text-primary-foreground"
                  onClick={() => boards.go(number, cell.path)}
                >
                  <San san={cell.node.san} />
                  {cell.node.nags.includes(2) && "?"}
                </button>
              ) : (
                <span key={`empty${i}`} className="px-1.5 text-muted-foreground">
                  {i === 0 ? "…" : ""}
                </span>
              ),
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
