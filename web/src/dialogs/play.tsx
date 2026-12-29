import { type ReactNode, useEffect, useRef, useState } from "react";
import { fail } from "@/lib/actions";
import type { EngineInfo } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useEngines } from "@/lib/data";
import { START_FEN, boardInfo, emptyTree, fenAt } from "@/lib/game";
import { type Key, useI18n } from "@/lib/i18n";
import { openDialog } from "@/lib/state";
import { DEFAULT_ELO, atStrength, humanModels, modelOf, nameWith } from "@/lib/strength";
import { clockOf, lineOnBoard, startGame } from "@/panels/play-open";
import type { Side } from "@/panels/play-rules";
import { type Choice, type Line, type Setup, loadMatches, matches, saveSetup } from "@/panels/play-session";
import { EngineSelect, Strength } from "@/panels/strength";
import { Button } from "@/ui/button";
import { MiniBoard } from "@/ui/chessboard";
import { Dialog } from "@/ui/dialog";
import { Input } from "@/ui/field";
import { cleanFen, draftOf, problemOf } from "./setup-position";

/** Minutes and seconds added per move. */
const TIMES = ["", "3+2", "5+3", "10+5", "15+10", "30+0"];
/** Limits of a time of one's own: minutes for the game, seconds per move. */
const MINUTES = { min: 0.5, max: 180, step: 0.5 };
const SECONDS = { min: 0, max: 180, step: 1 };
const within = (value: string, { min, max, step }: typeof MINUTES) => value !== "" && Number(value) >= min && Number(value) <= max && Number(value) % step === 0;
const COLORS = ["white", "random", "black"] as const;
const HINTS: Record<string, Key> = { maia: "play.maiaHint", stockfish: "play.stockfishHint", lc0: "play.lc0Hint" };
type From = "start" | "custom";

const close = () => openDialog(null);

/** The position of a pasted FEN, or why nobody can play from it. */
function readFen(value: string): { fen: string } | { problem: Key } {
  const draft = draftOf(value);
  if (!draft) return { problem: "play.badFen" };
  const problem = problemOf(draft);
  if (problem) return { problem: `board.setup.problem.${problem}` as Key };
  const fen = cleanFen(draft);
  return boardInfo(fen).over ? { problem: "play.overFen" } : { fen };
}

const problemIn = (value: string) => "problem" in readFen(value);

/** Everything about a new game against the computer. With `line` it goes on from there, otherwise from the usual start. */
export default function PlayDialog({ line: asked, side, watch: watching }: { line?: Line; side?: Side; watch?: boolean }) {
  const { t, num } = useI18n();
  const engines = useEngines();
  const setup = matches.use((s) => s.setup);
  const [given] = useState(() => {
    const known = asked ?? lineOnBoard();
    const fen = known && fenAt(known.tree, known.path);
    return known && fen && fen !== START_FEN && !boardInfo(fen).over ? { line: known, fen } : undefined;
  });
  const usual = given?.fen ?? START_FEN;
  const first: From = asked && given ? "custom" : "start";
  const [from, setFrom] = useState<From>(first);
  const [pasted, setPasted] = useState(usual);
  const field = useRef<HTMLInputElement>(null);
  /** The side of the board it was opened from counts for this game only. */
  const [color, setColor] = useState<Setup["color"]>(side);
  useEffect(() => void loadMatches().catch(fail), []);

  const list = engines.data ?? [];
  const models = humanModels(list);
  /** The engine that was chosen, or the first one that people can win against. */
  const find = (choice: Choice): Fighter | undefined => {
    const model = modelOf(models, choice.engine) ?? models[0];
    const engine = list.find((e) => e.kind === "search" && e.id === choice.engine) ?? list.find((e) => e.id === model?.id) ?? list[0];
    if (!engine) return undefined;
    const elo = engine.elo && model ? atStrength(model, choice.elo ?? DEFAULT_ELO).elo : undefined;
    return { engine, elo, name: nameWith(engine, elo) };
  };
  const [watch, setWatch] = useState(!!watching);
  const against = find(setup);
  const [white, black] = [find(setup.white ?? { engine: "stockfish" }), find(setup.black ?? { engine: "lc0" })];
  const colour = color ?? setup.color ?? "random";
  const time = setup.time ?? "";
  /** What is typed for a time of one's own, also while it makes no sense. Missing while a usual one is chosen. */
  const [typed, setTyped] = useState<readonly [string, string]>();
  const own = typed ?? (TIMES.includes(time) ? undefined : (time.split("+") as [string, string]));
  const timeless = !!own && !(within(own[0], MINUTES) && within(own[1], SECONDS));
  const typeTime = (minutes: string, seconds: string) => {
    setTyped([minutes, seconds]);
    if (within(minutes, MINUTES) && within(seconds, SECONDS)) saveSetup({ time: `${Number(minutes)}+${Number(seconds)}` });
  };

  const read = from === "custom" ? readFen(pasted) : { fen: START_FEN };
  const problem = "problem" in read ? read.problem : undefined;
  const fen = "fen" in read ? read.fen : usual;
  /** The moves that led to the position come along, unless another one was entered. */
  const line = from === "custom" && given && pasted.trim() === given.fen ? given.line : { tree: emptyTree(fen), path: [] };

  const start = () => {
    if (!against || !white || !black || problem || timeless) return;
    close();
    const common = { clock: clockOf(time), line };
    const game = watch
      ? startGame({ ...common, side: "white", engine: black.engine.id, elo: black.elo, rival: { engine: white.engine.id, elo: white.elo } }, black.name, white.name)
      : startGame({ ...common, side: colour === "random" ? (Math.random() < 0.5 ? "white" : "black") : colour, engine: against.engine.id, elo: against.elo }, against.name);
    game.catch(fail);
  };

  return (
    <Dialog
      wide
      title={t("play.dialog")}
      onClose={close}
      footer={
        <>
          <span className="min-w-0 flex-1 self-center truncate text-muted-foreground">{watch ? white && black && `${white.name} – ${black.name}` : against && t("play.summary", { name: against.name })}</span>
          <Button size="large" onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button variant="default" size="large" autoFocus disabled={!against || !!problem || timeless} onClick={start}>
            {t("play.start")}
          </Button>
        </>
      }
    >
      {engines.error && <p className="text-destructive">{t("common.failed", { reason: engines.error.message })}</p>}
      <div className="grid gap-6 sm:grid-cols-[15rem_minmax(0,1fr)]">
        <Part title={t("play.from")}>
          <MiniBoard fen={fen} flipped={!watch && colour === "black"} className={cn("max-w-60 rounded-md", problem && "opacity-45")} />
          <div className="grid max-w-60 grid-flow-col auto-cols-fr gap-1">
            <Button className="px-0" aria-pressed={from === "start"} onClick={() => setFrom("start")}>
              {t("play.fromStart")}
            </Button>
            <Button
              className="px-0"
              aria-pressed={from === "custom"}
              onClick={() => {
                if (problemIn(pasted)) setPasted(usual);
                setFrom("custom");
                field.current?.select();
              }}
            >
              {t("play.fromCustom")}
            </Button>
          </div>
          <Input
            ref={field}
            className="max-w-60"
            aria-label="FEN"
            title={t("play.pasteFen")}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={!!problem}
            value={from === "start" ? START_FEN : pasted}
            onPointerDown={(e) => {
              // The first click marks everything, so that pasting replaces it. The next one places the cursor.
              if (e.currentTarget.ownerDocument.activeElement === e.currentTarget) return;
              e.preventDefault();
              e.currentTarget.select();
              e.currentTarget.focus();
            }}
            onChange={(e) => {
              setPasted(e.target.value);
              setFrom("custom");
            }}
            onBlur={() => pasted.trim() || (setPasted(usual), setFrom(first))}
          />
          <p role="status" className="min-h-[18px] max-w-60 text-destructive">
            {problem && t(problem)}
          </p>
        </Part>
        <div className="grid content-start gap-5">
          <div role="group" aria-label={t("play.who")} className="grid grid-cols-2">
            <Button className="rounded-r-none" aria-pressed={!watch} onClick={() => setWatch(false)}>
              {t("play.self")}
            </Button>
            <Button className="-ml-px rounded-l-none" aria-pressed={watch} onClick={() => setWatch(true)}>
              {t("play.engines")}
            </Button>
          </div>
          {watch ? (
            <>
              <Opponent label={t("common.white")} engines={list} fighter={white} choice={setup.white} onChange={(c) => saveSetup({ white: { ...setup.white, ...c } })} />
              <Opponent label={t("common.black")} engines={list} fighter={black} choice={setup.black} onChange={(c) => saveSetup({ black: { ...setup.black, ...c } })} />
            </>
          ) : (
            <>
              <Opponent label={t("play.opponent")} engines={list} fighter={against} choice={setup} onChange={saveSetup} explained />
              <Part title={t("play.color")}>
                <div className="grid grid-cols-3 gap-1">
                  {COLORS.map((c) => (
                    <Button
                      key={c}
                      className="px-0"
                      aria-pressed={colour === c}
                      onClick={() => {
                        setColor(c);
                        saveSetup({ color: c });
                      }}
                    >
                      <span aria-hidden="true" className="size-3 rounded-full border border-muted-foreground" style={{ background: { white: "var(--win)", black: "var(--loss)", random: "linear-gradient(90deg, var(--win) 50%, var(--loss) 50%)" }[c] }} />
                      {c === "random" ? t("play.random") : t(`common.${c}`)}
                    </Button>
                  ))}
                </div>
              </Part>
            </>
          )}
          <Part title={t("play.time")}>
            <div className="grid grid-cols-[repeat(7,auto)] gap-1">
              {TIMES.map((value) => (
                <Button key={value} className="px-0" aria-pressed={!own && time === value} onClick={() => {
                    setTyped(undefined);
                    saveSetup({ time: value });
                  }}>
                  {value || t("play.noClock")}
                </Button>
              ))}
              <Button
                className="px-0"
                aria-pressed={!!own}
                onClick={() => {
                  const [minutes = "10", seconds = "0"] = time ? time.split("+") : [];
                  if (!own) typeTime(minutes, seconds);
                }}
              >
                {t("play.ownTime")}
              </Button>
            </div>
            {own && (
              <div className="grid grid-cols-2 gap-3">
                <label className="grid gap-1">
                  {t("play.minutes")}
                  <Input type="number" {...MINUTES} aria-invalid={!within(own[0], MINUTES)} value={own[0]} onChange={(e) => typeTime(e.target.value, own[1])} />
                </label>
                <label className="grid gap-1">
                  {t("play.seconds")}
                  <Input type="number" {...SECONDS} aria-invalid={!within(own[1], SECONDS)} value={own[1]} onChange={(e) => typeTime(own[0], e.target.value)} />
                </label>
                {timeless && (
                  <p role="status" className="col-span-2 text-destructive">
                    {t("play.badTime", { min: num(MINUTES.min), minutes: MINUTES.max, seconds: SECONDS.max })}
                  </p>
                )}
              </div>
            )}
          </Part>
        </div>
      </div>
    </Dialog>
  );
}

interface Fighter {
  engine: EngineInfo;
  elo?: number;
  name: string;
}

function Opponent({ label, engines, fighter, choice, onChange, explained }: { label: string; engines: EngineInfo[]; fighter?: Fighter; choice?: Choice; onChange: (choice: Choice) => void; /** Says how it plays. */ explained?: boolean }) {
  const { t } = useI18n();
  const hint = explained && fighter && HINTS[fighter.engine.family];
  return (
    <Part title={label}>
      <EngineSelect engines={engines} engine={fighter?.engine.id} elo={choice?.elo} label={label} className="h-8 w-full max-w-none flex-none" onChange={onChange} />
      {fighter?.engine.elo && <Strength engines={engines} engine={fighter.engine.id} elo={fighter.elo} onChange={onChange} />}
      {hint && <p className="text-pretty text-muted-foreground">{t(hint)}</p>}
    </Part>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid content-start gap-2.5">
      <h3 className="heading">{title}</h3>
      {children}
    </section>
  );
}
