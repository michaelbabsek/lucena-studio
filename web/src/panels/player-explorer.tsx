import { BookMarked, ChevronLeft, ChevronsLeft, ExternalLink, Lock, LockOpen, Table2 } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Filter } from "@/lib/api";
import { movesFrom, placesOf, positionKey } from "@/lib/book";
import { useBooks } from "@/lib/books";
import { cn } from "@/lib/cn";
import { type Path, START_FEN, fenAt, nodeAt, nodesAlong, play } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import type { Who } from "@/lib/people";
import { boardOf, boards, state, useBoard } from "@/lib/state";
import { useWidth } from "@/lib/width";
import { Button } from "@/ui/button";
import { San } from "@/ui/san";
import { useOpening } from "./explorer-data";
import { State } from "./explorer-empty";
import { FilterBar } from "./filter-bar";
import { PointsMark, SideDot } from "./games-view";
import type { PlayerGame, Side } from "./player-api";
import { openAt, openPlayerGame, playOn, showBoard, turnTo, useFollowed } from "./player-board";
import { type Answer, useAnswer, useLastKnown } from "./player-explorer-data";
import { ago, isStart, numberOf, otherSide, readHeld, turnOf, writeHeld } from "./player-explorer-logic";
import { readFilter, savePlayerFilter } from "./player-filter-store";
import type { Options } from "./player-logic";
import { openPlayerPosition } from "./player-open";
import { Results, focus, useGames } from "./players-parts";

interface Props {
  who: Who;
  name: string;
  options: Options;
  /** Changes `params.options`; undefined removes a key. */
  set: (change: Record<string, string | undefined>) => void;
  panelId: string;
}

const SIDES: Side[] = ["white", "black"];

/** The user's repertoire, if it has moves in this position. */
function useRepertoire(fen: string): { name: string; ucis: ReadonlySet<string> } | undefined {
  const { book } = useBooks();
  const tree = book?.tree;
  const places = useMemo(() => tree && placesOf(tree), [tree]);
  return useMemo(() => {
    const here = places?.get(positionKey(fen));
    return book && here ? { name: book.name, ucis: new Set(movesFrom(book.tree, here).map((n) => n.uci)) } : undefined;
  }, [book, places, fen]);
}

/** What a player chose in the position on the board, and what others played against them. */
export function PlayerMoves({ who, name, options, set, panelId }: Props) {
  const { t } = useI18n();
  const total = useGames();
  const short = name.split(",")[0]?.trim() || name;

  // The colour of the common filter decides; without one this window has a side of its own, and the table shows both.
  const filter = useMemo(() => readFilter(options), [options.filter]);
  const { color, ...rest } = filter;
  const side: Side = color ?? (options.side === "black" ? "black" : "white");
  const onSide = (next: Side) => (color ? savePlayerFilter(who, { ...filter, color: next }) : set({ side: next }));
  const filtered = Object.keys(rest).length > 0;

  const held = useMemo(() => readHeld(options.explorerHeld), [options.explorerHeld]);
  const board = useFollowed();
  const shown = useBoard(board ?? 0);
  const { tree, path } = held ?? shown;
  const nodes = useMemo(() => nodesAlong(tree, path), [tree, path]);
  const fens = useMemo(() => [tree.start, ...nodes.map((n) => n.fen)], [tree.start, nodes]);
  const fen = fens.at(-1) ?? tree.start;
  const active = !!held || board !== undefined;

  const { answer, fresh, error, reload } = useAnswer(who, side, fen, rest, active);
  const nothing = fresh && answer?.data.total.games === 0;
  const last = useLastKnown(who, side, fens, rest, nothing);
  const opening = useOpening(fens);
  const repertoire = useRepertoire(answer?.fen ?? fen);

  // After the other colour was chosen, a looked-up line turns with it.
  const before = useRef(side);
  useEffect(() => {
    if (before.current !== side && board !== undefined && !held) turnTo(board, side);
    before.current = side;
  }, [side, board, held]);

  const [pointed, setPointed] = useState<{ fen: string; uci: string } | null>(null);
  const arrow = pointed?.fen === fen ? pointed.uci : null;
  useEffect(() => {
    if (!arrow || board === undefined) return;
    boards.hint(board, panelId, { fen, uci: arrow, family: "masters", cp: null, mate: null });
    return () => boards.hint(board, panelId, null);
  }, [board, panelId, fen, arrow]);

  // Whoever works with the keyboard stays in the table: its rows are others after every move.
  const table = useRef<HTMLDivElement>(null);
  const stay = useRef(false);
  useEffect(() => {
    if (!fresh || !stay.current) return;
    stay.current = false;
    table.current?.querySelector<HTMLElement>("button[data-move]")?.focus();
  }, [fresh, answer]);

  const go = (to: Path) => {
    if (held) set({ explorerHeld: writeHeld({ tree: held.tree, path: to }) });
    else if (board !== undefined) boards.go(board, to);
  };
  const move = (uci: string, byKey: boolean) => {
    // Older moves may still be on screen while the new position loads.
    if (answer?.fen !== fen) return;
    stay.current = byKey;
    if (held) {
      const next = play(held.tree, held.path, uci);
      if (next) set({ explorerHeld: writeHeld(next) });
    } else if (board !== undefined) playOn(board, uci);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const from = e.target as Partial<HTMLElement>;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(from.tagName ?? "")) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      stay.current = from.dataset?.move !== undefined;
      // The keys of the page step through the board, which stands still for this view.
      if (!held) return;
      if (e.key === "ArrowLeft" && path.length) go(path.slice(0, -1));
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    const buttons = [...(table.current?.querySelectorAll<HTMLElement>("button[data-move]") ?? [])];
    const at = buttons.findIndex((b) => b === e.target);
    if (at < 0) return;
    e.preventDefault();
    e.stopPropagation();
    buttons[at + step]?.focus();
  };

  if (!active) {
    return <State actions={<Button variant="default" onClick={() => showBoard(side)}>{t("playerExplorer.showBoard")}</Button>}>{t("playerExplorer.noBoard")}</State>;
  }

  const other = otherSide(side);
  const colour = (s: Side) => t(s === "white" ? "common.white" : "common.black");
  const none = (): ReactNode => {
    const node = last ? nodes[last - 1] : undefined;
    return (
      <State
        actions={
          <>
            {last !== null && last < path.length && (
              <Button variant="default" onClick={() => go(path.slice(0, last))}>
                {node ? <span>{t("playerExplorer.backTo")} {numberOf(fens[last - 1] ?? START_FEN)}<San san={node.san} /></span> : t("playerExplorer.toStart")}
              </Button>
            )}
            {!!answer?.other && <Button onClick={() => onSide(other)}>{colour(other)}: {total(answer.other)}</Button>}
            {filtered && <Button onClick={() => savePlayerFilter(who, color ? { color } : {})}>{t("playerExplorer.noFilter")}</Button>}
          </>
        }
      >
        {t("player.none")}
      </State>
    );
  };
  const content = (): ReactNode => {
    if (error) return <State actions={<Button onClick={reload}>{t("common.retry")}</Button>}><span role="alert">{t("common.failed", { reason: error.message })}</span></State>;
    if (!answer) return <State>{t("common.loading")}</State>;
    if (nothing) return none();
    return (
      <div className={cn("transition-opacity duration-150", !fresh && "opacity-55 delay-150")} aria-busy={!fresh}>
        <Moves
          answer={answer}
          next={held ? undefined : nodeAt(tree, [...path, 0])?.uci}
          repertoire={repertoire}
          play={move}
          point={(uci) => setPointed(uci && answer.fen === fen ? { fen, uci } : null)}
        />
        <Games
          games={answer.data.games}
          open={(g, newBoard) => void openPlayerGame(g, { fen: answer.fen, newBoard })}
          inTable={board !== undefined && (!held || onBoard) && !isStart(fen) ? () => openPlayerPosition(who, board) : undefined}
        />
      </div>
    );
  };

  const plays = answer && !nothing && !error ? answer : undefined;
  const own = turnOf(fen) === side;
  const turn = own ? "playerExplorer.own" : "playerExplorer.against";
  const onBoard = board !== undefined && positionKey(fenAt(shown.tree, shown.path)) === positionKey(fen);
  const icon = "size-6";

  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <div className="flex shrink-0 items-center gap-0.5 border-b border-border px-1.5 py-1">
        <Button size="icon" variant="ghost" className={icon} disabled={!path.length} aria-label={t("playerExplorer.toStart")} title={t("playerExplorer.toStart")} onClick={() => go([])}>
          <ChevronsLeft />
        </Button>
        <Button size="icon" variant="ghost" className={icon} disabled={!path.length} aria-label={t("playerExplorer.back")} title={t("playerExplorer.back")} onClick={() => go(path.slice(0, -1))}>
          <ChevronLeft />
        </Button>
        <div role="group" aria-label={t("playerExplorer.colour", { name })} className="mx-1 flex shrink-0 rounded-md border border-border p-px">
          {SIDES.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={s === side}
              title={colour(s)}
              onClick={() => s !== side && onSide(s)}
              className={cn("flex h-5 cursor-pointer items-center gap-1 rounded-[4px] px-1.5 text-muted-foreground hover:text-foreground aria-pressed:bg-selected aria-pressed:font-semibold aria-pressed:text-foreground", focus)}
            >
              <span aria-hidden="true" className="flex">
                <SideDot side={s} label="" />
              </span>
              <span className="@max-sm:sr-only">{colour(s)}</span>
            </button>
          ))}
        </div>
        <span aria-live="polite" title={t(turn, { name: short })} className={cn("min-w-0 shrink truncate rounded-[4px] px-1.5 leading-5 font-semibold", own ? "bg-tag text-tag-foreground" : "bg-muted text-muted-foreground")}>
          {own ? short : t("playerExplorer.opponent")}
        </span>
        <span className="ml-1 hidden min-w-0 flex-1 truncate text-xs text-muted-foreground @md:block" title={opening ? `${opening.eco} ${opening.name}` : undefined}>
          {opening && `${opening.eco} ${opening.name}`}
        </span>
        <span className="ml-auto shrink-0 px-1 text-muted-foreground">{plays && total(plays.data.total.games)}</span>
        <Button
          size="icon"
          variant="ghost"
          className={icon}
          aria-pressed={!!held}
          aria-label={t("playerExplorer.hold")}
          title={t(held ? "playerExplorer.follow" : "playerExplorer.holdHint")}
          onClick={() => set({ explorerHeld: held ? undefined : writeHeld({ tree, path }) })}
        >
          {held ? <Lock /> : <LockOpen />}
        </Button>
      </div>
      {held && (
        <div className="flex shrink-0 items-center gap-1 border-b border-border bg-tag px-2.5 py-0.5 text-tag-foreground">
          <MoveLine sans={nodes.map((n) => n.san)} fens={fens} go={(n) => go(path.slice(0, n))} />
          {held.tree.start === START_FEN && !onBoard && (
            <Button size="icon" variant="ghost" className={cn(icon, "text-current")} aria-label={t("playerExplorer.toBoard")} title={t("playerExplorer.toBoard")} onClick={() => openAt(nodes.map((n) => n.san), side)}>
              <ExternalLink />
            </Button>
          )}
        </div>
      )}
      {/* Its suggestions lie over the head of the table. */}
      <div className="relative z-20 flex shrink-0 border-b border-border px-2 py-0.5">
        <FilterBar of={{ who }} view="player" filter={filter} onChange={(next: Filter) => savePlayerFilter(who, next)} />
      </div>
      <div ref={table} className="min-h-0 flex-1 overflow-y-auto">
        {/* Keeps messages at the top, where they are seen in a low window as well. */}
        <div>{content()}</div>
      </div>
    </div>
  );
}

/** The moves up to a held position; a click goes back to one of them. Long lines scroll and show their end. */
function MoveLine({ sans, fens, go }: { sans: string[]; fens: string[]; go: (count: number) => void }) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const [attach, width] = useWidth(box);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [sans.length, width]);
  return (
    <div ref={attach} role="group" aria-label={t("playerExplorer.line")} className="flex max-h-12 min-h-6 min-w-0 flex-1 flex-wrap items-center overflow-y-auto">
      {!sans.length && t("playerExplorer.start")}
      {sans.map((san, i) => (
        <button
          key={i}
          type="button"
          aria-current={i === sans.length - 1 ? "step" : undefined}
          className={cn("h-6 cursor-pointer rounded-sm px-0.5 whitespace-nowrap hover:underline", focus, i === sans.length - 1 && "font-semibold")}
          onClick={() => go(i + 1)}
        >
          {(i === 0 || turnOf(fens[i] ?? START_FEN) === "white") && <span className="opacity-70">{numberOf(fens[i] ?? START_FEN)}</span>}
          <San san={san} />
        </button>
      ))}
    </div>
  );
}

const cell = "px-1.5 first:pl-2.5 last:pr-2.5";

interface MovesProps {
  answer: Answer;
  /** Next move of the game on the board. */
  next: string | undefined;
  repertoire: { name: string; ucis: ReadonlySet<string> } | undefined;
  play: (uci: string, byKey: boolean) => void;
  point: (uci: string | null) => void;
}

function Moves({ answer, next, repertoire, play, point }: MovesProps) {
  const { t, num, date, language } = useI18n();
  const { data, fen } = answer;
  if (!data.moves.length) return <p className="px-2.5 py-2 text-muted-foreground">{t("playerExplorer.end")}</p>;
  const moves = [...data.moves].sort((a, b) => b.tally.games - a.tally.games);
  const most = moves[0]?.tally.games ?? 1;
  const head = (label: string, className?: string, title?: string) => (
    <th scope="col" title={title} className={cn(cell, "heading h-6 text-left font-normal whitespace-nowrap", className)}>
      {label}
    </th>
  );
  return (
    <table className="w-full border-separate border-spacing-0">
      <thead className="sticky top-0 z-10 bg-card shadow-[0_1px_0_var(--border)]">
        <tr>
          {head(t("players.move"))}
          {head(t("common.games"), "w-1/4")}
          {head(t("playerExplorer.results"), "w-2/5", [t("games.won"), t("games.drawn"), t("games.lost")].join(" / "))}
          {head(t("playerExplorer.lastPlayed"), "hidden text-right @xs:table-cell")}
        </tr>
      </thead>
      <tbody>
        {moves.map((m) => {
          const mark = repertoire?.ucis.has(m.uci) && t("playerExplorer.inRepertoire", { name: repertoire.name });
          return (
            <tr
              key={m.uci}
              className={cn("h-8 cursor-pointer hover:bg-muted has-focus-visible:bg-muted [&>*]:border-b [&>*]:border-border", next === m.uci && "bg-selected hover:bg-selected")}
              onMouseEnter={() => point(m.uci)}
              onMouseLeave={() => point(null)}
              onClick={() => play(m.uci, false)}
            >
              <th scope="row" className={cn(cell, "text-left font-normal whitespace-nowrap")}>
                <button
                  type="button"
                  data-move={m.uci}
                  title={next === m.uci ? t("playerExplorer.nextMove") : undefined}
                  className={cn("cursor-pointer rounded-sm font-semibold", focus)}
                  onFocus={(e) => e.currentTarget.matches(":focus-visible") && point(m.uci)}
                  onBlur={() => point(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    // A click without a pointer comes from Enter or the space bar.
                    play(m.uci, e.detail === 0);
                  }}
                >
                  {numberOf(fen)}
                  <San san={m.san} />
                </button>
                {mark && (
                  <span title={mark} className="ml-1.5 inline-block align-middle text-muted-foreground">
                    <BookMarked aria-hidden="true" className="size-3" />
                    <span className="sr-only">{mark}</span>
                  </span>
                )}
              </th>
              <td className={cell}>
                <span className="grid gap-0.5">
                  <span className="leading-4">{num(m.tally.games)}</span>
                  <span aria-hidden="true" className="h-0.75 min-w-0.5 rounded-full bg-primary/60" style={{ width: `${(m.tally.games / most) * 100}%` }} />
                </span>
              </td>
              <td className={cell}>
                <Results tally={m.tally} />
              </td>
              <td className={cn(cell, "hidden text-right whitespace-nowrap text-muted-foreground @xs:table-cell")} title={date(m.last)}>
                {ago(m.last, language) || "–"}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const SHOWN = 10;

/** The newest games with the position, opened right there. */
function Games({ games, open, inTable }: { games: PlayerGame[]; open: (game: PlayerGame, newBoard: boolean) => void; inTable?: () => void }) {
  const { t, date } = useI18n();
  state.use((s) => s.boards[s.active]?.origin);
  const origin = boardOf(state.get().active).origin;
  if (!games.length) return null;
  return (
    <section aria-label={t("playerExplorer.newest")} className="pb-1.5">
      <header className="flex h-7 items-center gap-1 px-2.5">
        <h3 className="heading">{t("playerExplorer.newest")}</h3>
        {inTable && (
          <Button size="icon" variant="ghost" className="size-6" aria-label={t("playerExplorer.inTable")} title={t("playerExplorer.inTable")} onClick={inTable}>
            <Table2 />
          </Button>
        )}
      </header>
      <ul>
        {games.slice(0, SHOWN).map((g) => {
          const current = origin?.source === g.source && origin.id === g.id;
          return (
            <li key={`${g.source} ${g.id}`}>
              <button
                type="button"
                title={g.event || undefined}
                aria-current={current || undefined}
                onClick={(e) => open(g, e.metaKey || e.ctrlKey)}
                className={cn("flex h-6 w-full cursor-pointer items-center gap-2 px-2.5 text-left hover:bg-muted focus-visible:ring-inset", focus, current && "bg-selected hover:bg-selected")}
              >
                <PointsMark outcome={g.outcome === "open" ? null : g.outcome} />
                <span className="min-w-0 flex-1 truncate">
                  {g.opponent || "?"} <span className="text-muted-foreground">{g.opponentElo ?? ""}</span>
                </span>
                <span className="hidden min-w-0 flex-1 truncate text-muted-foreground @md:block">{g.opening ?? g.event}</span>
                <span className="shrink-0 text-muted-foreground">{date(g.date)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
