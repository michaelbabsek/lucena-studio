import { Play, Search as SearchIcon, Square } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { boardOf, boards, useBoard } from "@/lib/state";
import { Button } from "@/ui/button";
import { San } from "@/ui/san";
import { outcomeOf } from "./engine-logic";
import PitfallsBook from "./pitfalls-book";
import { PitfallsControls, scopeOf, useSettings } from "./pitfalls-controls";
import { LineView } from "./pitfalls-line";
import { LineList } from "./pitfalls-list";
import { type PitLine, type Place, arrange, keyOf, labelled, onLine, pathOf, placeOf, samePlace, sameSettings, sideOf, usePitfalls } from "./pitfalls-logic";
import { Swatch } from "./report-parts";
import { Message, Panel } from "./shared";
import type { PanelProps } from "./types";

/** Looks for lines in which players of a chosen strength go wrong, without giving up more than allowed. */
export default function PitfallsPanel(props: PanelProps) {
  const book = scopeOf(props.params) === "book";
  return (
    <>
      {/* Stays, so that its lines are still there on the way back. */}
      <div className="h-full" hidden={book}>
        <PositionSearch {...props} hidden={book} />
      </div>
      {book && <PitfallsBook {...props} />}
    </>
  );
}

function PositionSearch({ hidden, ...props }: PanelProps & { hidden: boolean }) {
  const { params } = props;
  const { t, num } = useI18n();
  const number = params.board ?? 1;
  const board = useBoard(number);
  const { settings, model, loading, error: failed, reload } = useSettings(params);
  const { search, running, error, run, stop } = usePitfalls();
  const [open, setOpen] = useState<string | null>(null);
  const [left, setLeft] = useState<string | null>(null);
  // Kept here, so that they are still unfolded on the way back from a line.
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());

  const here = placeOf(board.tree, board.path);
  const outcome = outcomeOf(here.fen);
  // What was found belongs to its position. It is there while the board shows this position or one of its lines.
  const belongs = !!search && (open === null ? samePlace(search.place, here) : onLine(search.place, open.split(" "), here));

  const go = useCallback(
    (place: Place, ucis: string[]) => {
      const path = pathOf(boardOf(number).tree, place);
      if (!path) return;
      boards.go(number, path);
      boards.play(number, ...ucis);
      boards.activate(number);
    },
    [number],
  );
  const start = (place = here) => {
    setOpen(null);
    setLeft(null);
    if (!samePlace(place, here)) go(place, []);
    run(place, settings);
  };

  useEffect(() => {
    if (hidden) stop();
  }, [hidden, stop]);

  // Whoever leaves an open line for another position finds the list when they come back.
  useEffect(() => {
    if (!belongs) setOpen(null);
  }, [belongs]);

  // While it searches it follows the board, and other settings start it anew. Neither at every step on the way.
  const changed = !!search && !sameSettings(search.settings, settings);
  const latest = useRef(start);
  latest.current = start;
  const position = [here.start, ...here.moves].join(" ");
  useEffect(() => {
    if (!running || !search || (belongs && !changed)) return;
    const timer = setTimeout(() => {
      if (belongs) latest.current(search.place);
      else if (outcome) stop();
      else latest.current();
    }, 600);
    return () => clearTimeout(timer);
  }, [running, belongs, changed, position, settings.engine, settings.elo, settings.pace, settings.delta, settings.lines]);

  const lines = useHeld(search?.lines ?? [], open, search?.place.fen);
  const index = open === null ? -1 : lines.findIndex((l) => keyOf(l) === open);

  // A line begins with its first move on the board. From there the user goes through it.
  const enter = (line: PitLine | undefined) => {
    if (!line || !search) return;
    setOpen(keyOf(line));
    go(search.place, line.moves.slice(0, 1).map((m) => m.uci));
  };
  const unfold = (key: string) =>
    setUnfolded((old) => {
      const next = new Set(old);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const seconds = search?.seconds ?? 0;
  const time = `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

  let content;
  if (loading) content = <Message>{t("common.loading")}</Message>;
  else if (failed) content = <Message action={{ label: t("common.retry"), run: reload }}>{t("common.failed", { reason: failed })}</Message>;
  else if (!model) content = <Message>{t("pitfalls.missing")}</Message>;
  else if (error && belongs && !lines.length) content = <Message action={{ label: t("common.retry"), run: () => start(search.place) }}>{t("common.failed", { reason: error })}</Message>;
  else if (!belongs) content = <Message>{t(outcome ? "pitfalls.over" : running ? "pitfalls.starting" : "pitfalls.intro")}</Message>;
  else if (!lines.length) content = <Message>{t(running ? "pitfalls.starting" : search.done ? "pitfalls.none" : "pitfalls.stopped")}</Message>;
  else if (index >= 0)
    content = (
      <LineView
        key={open}
        place={search.place}
        line={lines[index] as PitLine}
        index={index}
        count={lines.length}
        now={here}
        go={(ucis) => go(search.place, ucis)}
        onBack={() => {
          setLeft(open);
          setOpen(null);
          go(search.place, []);
        }}
        onOther={(by) => enter(lines[index + by])}
      />
    );
  else content = <LineList fen={search.place.fen} lines={lines} focused={left} unfolded={unfolded} onUnfold={unfold} onOpen={(key) => enter(lines.find((l) => keyOf(l) === key))} />;

  const at = belongs ? search.place : undefined;
  const last = at?.moves.length ? labelled(at.start, at.moves, at.moves.length - 1)[0] : undefined;
  return (
    // In a low window all of it scrolls, so that the lines keep a useful height.
    <Panel className="overflow-y-auto">
      <PitfallsControls {...props}>
        <Button variant={running ? "outline" : "default"} disabled={!running && (!model || (!belongs && !!outcome))} onClick={() => (running ? stop() : start(belongs ? search.place : here))}>
          {running ? <Square className="size-2.5! fill-current" /> : <Play className="fill-current" />}
          {t(running ? "pitfalls.stop" : "pitfalls.search")}
        </Button>
      </PitfallsControls>
      {at && search && (
        <div className="flex min-h-7 shrink-0 flex-wrap items-center gap-x-3 border-b border-border bg-muted/60 px-2.5 py-0.5">
          <span className="flex items-center gap-1.5" title={t("pitfalls.side")}>
            <Swatch colour={sideOf(at)} />
            {t(`common.${sideOf(at)}`)}
          </span>
          <span className="font-semibold">
            {last ? (
              <>
                {t("pitfalls.after")} {last.label}
                <San san={last.san} />
              </>
            ) : (
              t("pitfalls.fromStart")
            )}
          </span>
          <span className="text-muted-foreground tabular-nums">
            {t(running ? "pitfalls.running" : search.done ? "pitfalls.finished" : "pitfalls.paused")} · {t("pitfalls.positions", { count: num(search.positions), time })}
          </span>
          {changed && !running && <span className="text-muted-foreground">{t("pitfalls.oldSettings")}</span>}
          {index >= 0 && !samePlace(at, here) && (
            <Button size="icon" className="ml-auto size-6" variant="ghost" disabled={!!outcome} aria-label={t("pitfalls.here")} title={t("pitfalls.here")} onClick={() => start(here)}>
              <SearchIcon />
            </Button>
          )}
          {error && lines.length > 0 && (
            <span role="alert" className="w-full text-destructive">
              {t("common.failed", { reason: error })}
            </span>
          )}
        </div>
      )}
      {content}
    </Panel>
  );
}

/** The lines as they were last shown, brought up to date without moving the one that is open. */
function useHeld(fresh: PitLine[], open: string | null, place: string | undefined): PitLine[] {
  const held = useRef<{ fresh: PitLine[]; place?: string; lines: PitLine[] }>({ fresh: [], lines: [] });
  const now = held.current;
  if (now.fresh !== fresh || now.place !== place) held.current = { fresh, place, lines: arrange(now.place === place ? now.lines : [], fresh, open) };
  return held.current.lines;
}
