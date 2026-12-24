import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import type { EngineInfo } from "@/lib/api";
import { useEngines } from "@/lib/data";
import { START_FEN, boardInfo, emptyTree, fenAt, isLegalFen } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { useMe } from "@/lib/me";
import { boardOf, openDialog, useBoard } from "@/lib/state";
import { DEFAULT_ELO, atStrength, humanModels, modelOf, nameWith } from "@/lib/strength";
import { Button } from "@/ui/button";
import { MiniBoard } from "@/ui/chessboard";
import { Chip } from "@/ui/chip";
import { getDock, newId, nextBoard, openPanel } from "@/workspace/dock";
import { ENDGAMES } from "./play-endgames";
import { Match } from "./play-match";
import { SITE, type Session, type Side, look, normal, other, turnOf } from "./play-rules";
import { type Exercise, School, exerciseName } from "./play-school";
import { type Start, begin, drop, loadMatches, matches, occupied, onlyLine, restore } from "./play-session";
import { BoardSelect, Footer, Message, Panel, Toolbar } from "./shared";
import { Network, Strength } from "./strength";
import type { PanelParams, PanelProps } from "./types";

const DEPTHS = [1, 2, 4, 6, 9, 13];
/** Minutes and seconds added per move. */
const TIMES = ["", "3+2", "5+3", "10+5", "15+10", "30+0"];
type Color = Side | "random";

/** Makes sure that the board can be seen: with the other boards, or next to this window instead of covering it. */
function showBoard(board: number, panel: string) {
  const dock = getDock();
  if (dock?.panels.some((p) => (p.params as PanelParams | undefined)?.kind === "board")) return openPanel("board", { board });
  dock?.addPanel({ id: newId("board"), component: "panel", params: { kind: "board", board }, position: { referencePanel: panel, direction: "left" } });
}

const today = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join(".");
};

export default function PlayPanel({ id, params, update }: PanelProps) {
  const { t } = useI18n();
  const number = params.board ?? 1;
  const options = params.options ?? {};
  const board = useBoard(number);
  const session = matches.use((s) => s.games[number]);
  const own = matches.use((s) => s.own);
  const loaded = matches.use((s) => s.loaded);
  const engines = useEngines();
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState<Start | null>(null);
  const set = (change: Record<string, string | number | boolean>) => update({ options: { ...params.options, ...change } });

  const connect = () => {
    setFailure(null);
    loadMatches().catch((e: unknown) => setFailure(e instanceof Error ? e.message : String(e)));
  };
  useEffect(connect, []);

  const run = (start: Start, on = number) => {
    setPending(null);
    begin(on, start);
    showBoard(on, id);
  };
  const request = (start: Start) => (occupied(number) ? setPending(start) : run(start));

  // Games are kept under the name the user has in his other games.
  const myName = useMe()[0] ?? t("play.you");
  const headers = (side: Side, opponent: string, event: string) => ({
    Event: event,
    Site: SITE,
    Date: today(),
    Round: "-",
    White: side === "white" ? myName : opponent,
    Black: side === "white" ? opponent : myName,
  });
  const nameOf = (id: string, elo?: number) => {
    const engine = engines.data?.find((e) => e.id === id);
    return engine ? nameWith(engine, elo) : id;
  };
  const exercise = (e: Exercise | { fen: string; side: Side }) => {
    const known = "id" in e ? e : undefined;
    request({
      kind: "endgame",
      side: e.side,
      engine: "stockfish",
      endgame: known?.id,
      goal: known?.goal,
      line: { tree: emptyTree(normal(e.fen)), path: [] },
      headers: headers(e.side, nameOf("stockfish"), known ? exerciseName(known, t) : t("play.position")),
    });
  };

  // The start page and other windows open this one with a position to play.
  const handled = useRef<unknown>(null);
  useEffect(() => {
    const { fen, side, endgame, ...rest } = params.options ?? {};
    if (!loaded || handled.current === params.options || (!fen && !endgame)) return;
    handled.current = params.options;
    const legal = typeof fen === "string" && isLegalFen(fen) ? normal(fen) : undefined;
    const known = [...ENDGAMES, ...own].find((e) => e.id === endgame || (e.fen === legal && e.side === side));
    update({ options: { ...rest, view: "endgames" } });
    if (known) exercise(known);
    else if (legal) exercise({ fen: legal, side: side === "white" || side === "black" ? side : turnOf(legal) });
  }, [loaded, params.options]);

  const again = (old: Session, switchSides: boolean) => {
    const side = switchSides ? other(old.side) : old.side;
    const { kind, engine, depth, elo, endgame, goal } = old;
    let line = { tree: emptyTree(old.start), path: [] as readonly number[] };
    const view = look(old, boardOf(number));
    if (view.at !== "gone") line = onlyLine(boardOf(number).tree, view.tip.slice(0, old.from));
    const clock = old.clock && clockOf(String(options.time ?? ""));
    request({ kind, engine, depth, elo, endgame, goal, side, clock, line, headers: headers(side, nameOf(engine, elo), old.headers.Event ?? "") });
  };

  const school = options.view === "endgames";
  const gone = session && look(session, board).at === "gone";
  const running = session && !gone;
  const known: Exercise | undefined = session?.endgame ? [...ENDGAMES, ...own].find((e) => e.id === session.endgame) : undefined;
  const index = ENDGAMES.findIndex((e) => e.id === session?.endgame);
  const later = [...ENDGAMES.slice(index + 1), ...ENDGAMES.slice(0, Math.max(index, 0))];
  const next = later.find((e) => !matches.get().progress[e.id]?.solved) ?? later[0];

  let content: ReactNode;
  if (failure) content = <Message action={{ label: t("common.retry"), run: connect }}>{t("common.failed", { reason: failure })}</Message>;
  else if (!loaded) content = <Message>{t("common.loading")}</Message>;
  else if (pending)
    content = (
      <div className="grid flex-1 place-content-center gap-3 p-5">
        <p className="font-display text-lg leading-6 font-semibold text-balance">{t("play.unsaved", { number })}</p>
        <p className="max-w-[52ch] text-muted-foreground">{t("play.unsavedHint")}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="default"
            autoFocus
            onClick={() => {
              const free = nextBoard();
              update({ board: free });
              run(pending, free);
            }}
          >
            {t("play.otherBoard")}
          </Button>
          <Button onClick={() => (occupied(number) ? openDialog({ type: "save", board: number }) : run(pending))}>{t(occupied(number) ? "play.saveFirst" : "play.start")}</Button>
          <Button onClick={() => run(pending)}>{t("play.overwrite")}</Button>
          <Button variant="ghost" onClick={() => setPending(null)}>
            {t("common.cancel")}
          </Button>
        </div>
      </div>
    );
  else if (running)
    content = (
      <Match
        key={`${number} ${session.start} ${session.side}`}
        panel={id}
        number={number}
        session={session}
        title={known ? exerciseName(known, t) : t("play.position")}
        idea={known && !known.name ? t(`play.eg.${known.id as (typeof ENDGAMES)[number]["id"]}.idea`) : undefined}
        onAgain={(switchSides) => again(session, switchSides)}
        onNext={index >= 0 && next ? () => exercise(next) : undefined}
        onLeave={() => {
          set({ view: session.kind === "endgame" ? "endgames" : "game" });
          drop(number);
        }}
      />
    );
  else
    content = (
      <>
        {gone && !session.over && (
          <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted px-3 py-2">
            <p className="min-w-40 flex-1">{t("play.gone", { name: known ? exerciseName(known, t) : nameOf(session.engine, session.elo), number })}</p>
            <Button
              size="small"
              onClick={() => {
                const target = occupied(number) ? nextBoard() : number;
                restore(number, target);
                if (target !== number) update({ board: target });
                showBoard(target, id);
              }}
            >
              {t("play.restore")}
            </Button>
            <Button size="small" variant="ghost" onClick={() => drop(number)}>
              {t("play.discard")}
            </Button>
          </div>
        )}
        {school ? (
          <School number={number} onStart={exercise} />
        ) : (
          <Setup
            number={number}
            options={options}
            set={set}
            engines={engines.data ?? []}
            failed={engines.error?.message}
            onStart={(setup) => request({ ...setup, kind: "game", headers: headers(setup.side, nameOf(setup.engine, setup.elo), t("play.event")) })}
          />
        )}
      </>
    );

  return (
    <Panel>
      <Toolbar>
        {running && !pending ? (
          <span className="font-semibold">{t(session.kind === "endgame" ? "play.endgames" : "play.game")}</span>
        ) : (
          <div role="group" className="flex">
            <Button className="rounded-r-none" aria-pressed={!school} onClick={() => set({ view: "game" })}>
              {t("play.game")}
            </Button>
            <Button className="-ml-px rounded-l-none" aria-pressed={school} onClick={() => set({ view: "endgames" })}>
              {t("play.endgames")}
            </Button>
          </div>
        )}
        <BoardSelect
          value={number}
          onChange={(value) => {
            setPending(null);
            update({ board: value });
          }}
        />
      </Toolbar>
      {content}
    </Panel>
  );
}

function clockOf(time: string): Session["clock"] {
  const [minutes, increment] = time.split("+").map(Number);
  if (!minutes) return undefined;
  return { white: minutes * 60_000, black: minutes * 60_000, increment: (increment ?? 0) * 1000 };
}

interface SetupProps {
  number: number;
  options: Record<string, string | number | boolean>;
  set: (change: Record<string, string | number | boolean>) => void;
  engines: EngineInfo[];
  failed?: string;
  onStart: (start: Pick<Start, "side" | "engine" | "depth" | "elo" | "clock" | "line">) => void;
}

function Setup({ number, options, set, engines, failed, onStart }: SetupProps) {
  const { t } = useI18n();
  const board = useBoard(number);
  const models = humanModels(engines);
  const stockfish = engines.find((e) => e.family === "stockfish");
  const model = modelOf(models, String(options.engine ?? "")) ?? modelOf(models, String(options.human ?? "")) ?? models[0];
  const human = model && atStrength(model, Number(options.elo ?? DEFAULT_ELO));
  const against = options.engine === stockfish?.id || !human ? stockfish : engines.find((e) => e.id === human.engine);
  const elo = against?.elo ? human?.elo : undefined;
  const name = against && nameWith(against, elo);
  const play = (choice: { engine: string; elo: number }) => set({ ...choice, human: choice.engine });
  const depth = Number(options.depth ?? 4);
  const color = (options.color ?? "random") as Color;
  const time = String(options.time ?? "");
  const fen = fenAt(board.tree, board.path);
  const usable = fen !== START_FEN && !boardInfo(fen).over;
  const fromBoard = usable && options.from === "board";

  const start = () => {
    if (!against) return;
    onStart({
      side: color === "random" ? (Math.random() < 0.5 ? "white" : "black") : color,
      engine: against.id,
      depth: against === stockfish ? depth : undefined,
      elo,
      clock: clockOf(time),
      line: fromBoard ? onlyLine(board.tree, board.path) : { tree: emptyTree(), path: [] },
    });
  };

  if (failed) return <Message>{t("common.failed", { reason: failed })}</Message>;
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        <div className="grid max-w-2xl gap-5">
          <section className="grid gap-3">
            <h3 className="heading">{t("play.opponent")}</h3>
            {human && (
              <Choice chip="maia" name="Maia" text={t("play.maiaHint")} chosen={against !== stockfish} onChoose={() => play(human)}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Strength engines={engines} engine={human.engine} elo={human.elo} onChange={play} className="flex-1 basis-48" />
                  <Network engines={engines} engine={human.engine} elo={human.elo} onChange={play} />
                </div>
              </Choice>
            )}
            {stockfish && (
              <Choice chip="stockfish" name={stockfish.name} text={t("play.stockfishHint")} chosen={against === stockfish} onChoose={() => set({ engine: stockfish.id })}>
                <div className="grid grid-cols-6 gap-1 @md:max-w-72">
                  {DEPTHS.map((d) => (
                    <Button key={d} className="px-0" aria-pressed={against === stockfish && depth === d} aria-label={t("play.depth", { depth: d })} onClick={() => set({ engine: stockfish.id, depth: d })}>
                      {d}
                    </Button>
                  ))}
                </div>
              </Choice>
            )}
          </section>
          <div className="grid gap-5 @2xl:grid-cols-2">
            <section className="grid content-start gap-2">
              <h3 className="heading">{t("play.color")}</h3>
              <div className="grid grid-cols-3 gap-1">
                {(["white", "random", "black"] as const).map((c) => (
                  <Button key={c} className="px-0" aria-pressed={color === c} onClick={() => set({ color: c })}>
                    <span aria-hidden="true" className="size-3 rounded-full border border-muted-foreground" style={{ background: { white: "var(--win)", black: "var(--loss)", random: "linear-gradient(90deg, var(--win) 50%, var(--loss) 50%)" }[c] }} />
                    {c === "random" ? t("play.random") : t(`common.${c}`)}
                  </Button>
                ))}
              </div>
            </section>
            <section className="grid content-start gap-2">
              <h3 className="heading">{t("play.time")}</h3>
              <div className="grid grid-cols-[repeat(6,auto)] gap-1">
                {TIMES.map((value) => (
                  <Button key={value} className="px-0" aria-pressed={time === value} onClick={() => set({ time: value })}>
                    {value || t("play.noClock")}
                  </Button>
                ))}
              </div>
            </section>
          </div>
          <section className="grid gap-2">
            <h3 className="heading">{t("play.from")}</h3>
            <div className="grid max-w-60 grid-cols-2 gap-3">
              <From fen={START_FEN} flipped={color === "black"} label={t("play.fromStart")} chosen={!fromBoard} onClick={() => set({ from: "start" })} />
              <From fen={fen} flipped={color === "black"} label={t("play.fromBoard", { number })} chosen={fromBoard} disabled={!usable} onClick={() => set({ from: "board" })} />
            </div>
          </section>
        </div>
      </div>
      <Footer className="min-h-12 px-3">
        <span className="min-w-0 flex-1 truncate">
          {name && t("play.summary", { name: against === stockfish ? `${name}, ${t("play.depth", { depth })}` : name })}
        </span>
        <Button variant="default" size="large" disabled={!against} onClick={start}>
          {t("play.start")}
        </Button>
      </Footer>
    </>
  );
}

function Choice({ chip, name, text, chosen, onChoose, children }: { chip: string; name: string; text: string; chosen: boolean; onChoose: () => void; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1.5">
      <Button aria-pressed={chosen} onClick={onChoose}>
        <Chip kind={chip} />
        {name}
      </Button>
      <p className="text-pretty text-muted-foreground">{text}</p>
      <div className={cn("col-span-2", !chosen && "opacity-60")}>{children}</div>
    </div>
  );
}

function From({ fen, flipped, label, chosen, disabled, onClick }: { fen: string; flipped: boolean; label: string; chosen: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={chosen} disabled={disabled} className="group grid cursor-pointer content-start gap-1.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-45" onClick={onClick}>
      <span className={cn("block overflow-hidden rounded-md ring-1 ring-border", chosen && "ring-3 ring-primary")}>
        <MiniBoard fen={fen} flipped={flipped} />
      </span>
      <span className={cn(chosen ? "font-semibold" : "text-muted-foreground")}>{label}</span>
    </button>
  );
}
