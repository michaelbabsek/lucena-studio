import { type ReactNode, useEffect, useRef, useState } from "react";
import { useEngines } from "@/lib/data";
import { emptyTree, isLegalFen } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { boardOf, openDialog, useBoard } from "@/lib/state";
import { nameWith } from "@/lib/strength";
import { Button } from "@/ui/button";
import { getDock, newId, nextBoard, openPanel, useBoardNumber } from "@/workspace/dock";
import { ENDGAMES } from "./play-endgames";
import { Match } from "./play-match";
import { type Session, type Side, look, normal, turnOf } from "./play-rules";
import { headersOf } from "./play-open";
import { type Exercise, School, exerciseName } from "./play-school";
import { type Start, begin, drop, loadMatches, matches, occupied, onlyLine, restore, saveSetup, setupOf } from "./play-session";
import { BoardSelect, Message, Panel, Toolbar } from "./shared";
import type { PanelParams, PanelProps } from "./types";

/** Makes sure that the board can be seen: with the other boards, or next to this window instead of covering it. */
function showBoard(board: number, panel: string) {
  const dock = getDock();
  if (dock?.panels.some((p) => (p.params as PanelParams | undefined)?.kind === "board")) return openPanel("board", { board });
  dock?.addPanel({ id: newId("board"), component: "panel", params: { kind: "board", board }, position: { referencePanel: panel, direction: "left" } });
}

export default function PlayPanel({ id, params, update }: PanelProps) {
  const { t } = useI18n();
  const number = params.board ?? 1;
  const label = useBoardNumber(number);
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
      headers: headersOf(e.side, nameOf("stockfish"), known ? exerciseName(known, t) : t("play.position")),
    });
  };

  // Other windows open this one with a position to play.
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

  /** The position in which the game or exercise began, with the moves that led to it. */
  const beginning = (old: Session) => {
    const view = look(old, boardOf(number));
    return view.at === "gone" ? { tree: emptyTree(old.start), path: [] } : onlyLine(boardOf(number).tree, view.tip.slice(0, old.from));
  };
  const again = (old: Session) => {
    const { kind, side, engine, elo, endgame, goal } = old;
    request({ kind, side, engine, elo, endgame, goal, line: beginning(old), headers: headersOf(side, nameOf(engine, elo), old.headers.Event ?? "") });
  };
  /** Asks for a new game with everything as it was in the old one. */
  const rematch = (old: Session) => {
    saveSetup(setupOf(old));
    openDialog({ type: "play", line: beginning(old), side: old.side, watch: !!old.rival });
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
        <p className="font-display text-lg leading-6 font-semibold text-balance">{t("play.unsaved", { number: label })}</p>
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
        onAgain={() => (session.kind === "endgame" ? again : rematch)(session)}
        onNext={index >= 0 && next ? () => exercise(next) : undefined}
        onLeave={() => {
          set({ view: session.kind === "endgame" ? "endgames" : "game" });
          drop(number);
          if (session.kind === "game" && session.over) openDialog({ type: "play" });
        }}
      />
    );
  else
    content = (
      <>
        {gone && !session.over && (
          <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted px-3 py-2">
            <p className="min-w-40 flex-1">{t("play.gone", { name: known ? exerciseName(known, t) : nameOf(session.engine, session.elo), number: label })}</p>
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
          <Message action={{ label: t("play.newGame"), run: () => openDialog({ type: "play" }) }}>{t("play.none")}</Message>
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
