import { Play, SlidersHorizontal, Square, Swords, X } from "lucide-react";
import { type FocusEvent, type PointerEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EngineInfo } from "@/lib/api";
import { useEngines } from "@/lib/data";
import { type Analysis, type Line, type Request, formatScore, useEngine } from "@/lib/engine";
import { START_FEN, boardInfo, describeLine, fenAt } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { boardOf, boards, notify, state, useBoard } from "@/lib/state";
import { DEFAULT_ELO, nameWith } from "@/lib/strength";
import { Button } from "@/ui/button";
import { MiniBoard } from "@/ui/chessboard";
import { Chip } from "@/ui/chip";
import { Select } from "@/ui/field";
import { San } from "@/ui/san";
import { Comparison, HumanMoves } from "./engine-human";
import { LineRow, Trace, moveFocus } from "./engine-lines";
import { SEARCH, countMoves, errorKind, fenAfter, lastMove, movesTo, outcomeOf, placePreview, threatFen } from "./engine-logic";
import { BoardSelect, Footer, Message, Panel, Toolbar } from "./shared";
import { EngineSelect, Strength } from "./strength";
import type { PanelProps } from "./types";

const DEPTHS = [10, 14, 18, 20, 22, 24, 26, 28, 30, 35, 40];
const LINES = [1, 2, 3, 4, 5, 6, 8, 10];
const THREADS = [1, 2, 3, 4, 6, 8, 10, 12, 16, 24, 32, 64].filter((n) => n < Math.max(2, navigator.hardwareConcurrency));
const withValue = (list: number[], value: number) => (list.includes(value) ? list : [...list, value].sort((a, b) => a - b));

export default function EnginePanel(props: PanelProps) {
  const { t } = useI18n();
  const { data, error, reload } = useEngines();
  if (!data) return <Panel>{error ? <Message action={{ label: t("common.retry"), run: reload }}>{t("common.failed", { reason: error.message })}</Message> : <Message>{t("common.loading")}</Message>}</Panel>;
  const engine = data.find((e) => e.id === props.params.engine);
  return engine ? <Session {...props} engine={engine} engines={data} /> : <Choice engines={data} onChoose={(id) => props.update({ engine: id, running: true })} />;
}

function Choice({ engines, onChoose }: { engines: EngineInfo[]; onChoose: (id: string) => void }) {
  const { t } = useI18n();
  return (
    <Panel className="justify-center gap-4 overflow-y-auto p-4">
      <p className="text-center text-balance text-muted-foreground">{t(engines.length ? "engine.choose" : "engine.none")}</p>
      <div className="flex flex-wrap justify-center gap-2">
        {engines.map((e) => (
          <Button key={e.id} onClick={() => onChoose(e.id)}>
            <Chip kind={e.family} />
            {e.name}
          </Button>
        ))}
      </div>
    </Panel>
  );
}

/** The move under the pointer. Until it is left, the window keeps showing the results it was found in. */
interface Pointed {
  moves: string;
  analysis: Analysis;
  place: { left: number; top: number; size: number };
}

function Session({ id, params, update, engine, engines }: PanelProps & { engine: EngineInfo; engines: EngineInfo[] }) {
  const { t, compact, num, language } = useI18n();
  const human = engine.kind === "policy";
  const number = params.board ?? 1;
  const running = params.running ?? false;
  const count = params.lines ?? (human ? 5 : 3);
  const threads = params.threads ?? 1;
  const elo = engine.elo ? (params.elo ?? DEFAULT_ELO) : undefined;
  const { tree, path, flipped } = useBoard(number);
  const position = fenAt(tree, path);
  const outcome = useMemo(() => outcomeOf(position), [position]);

  const [settings, setSettings] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [threatAt, setThreatAt] = useState<string | null>(null);
  const [pointed, setPointed] = useState<Pointed | null>(null);
  const root = useRef<HTMLDivElement>(null);

  // Moving on in the game ends the question what is threatened here.
  const opposite = useMemo(() => (human ? null : threatFen(position)), [human, position]);
  const threat = threatAt === position && opposite !== null;
  const fen = threat ? opposite : position;

  const request = useMemo<Request | null>(() => {
    if (outcome) return null;
    const work = human ? { lines: 1, threads: 1, elo } : { lines: count, threads, depth: params.depth };
    if (threat) return { fen, start: fen, moves: [], ...work };
    return { fen, start: tree.start === START_FEN ? undefined : tree.start, moves: movesTo(tree, path), ...work };
  }, [outcome, human, elo, count, threads, params.depth, threat, fen, tree, path]);
  const { analysis: live, busy, error, ready, loading, restart } = useEngine(engine.id, running, request);

  const held = pointed && pointed.analysis.fen === fen && pointed.analysis.engine === engine.id && pointed.analysis.elo === elo ? pointed : null;
  const analysis = held?.analysis ?? live;
  const current = analysis.fen === fen && analysis.engine === engine.id;
  // For a moment the old results stay, so that nothing flickers while stepping through a game.
  const stale = !current;
  const lines = analysis.engine === engine.id ? analysis.lines.slice(0, count) : [];
  const chances = analysis.engine.startsWith(engine.family) ? analysis.chances : [];
  const best = live.lines[0];
  const legal = useMemo(() => countMoves(fen), [fen]);

  const answer = live.fen === position && live.engine === engine.id && !outcome ? (human ? live.chances[0] && { uci: live.chances[0].uci, cp: null, mate: null, depth: undefined } : best && { uci: best.pv[0] ?? "", cp: best.cp, mate: best.mate, depth: best.depth }) : undefined;
  const showing = running && !threat && !outcome && !error;
  useEffect(() => {
    if (showing) return () => boards.hint(number, id, null);
  }, [showing, number, id, engine.id]);
  useEffect(() => {
    if (showing && answer?.uci) boards.hint(number, id, { fen: position, family: engine.family, ...answer });
  }, [showing, number, id, engine.family, position, answer?.uci, answer?.cp, answer?.mate, answer?.depth]);

  const hints = state.use((s) => s.hints[number]);
  const stockfish = human ? Object.values(hints ?? {}).find((h) => h.family === "stockfish" && !h.quiet) : undefined;
  const bestSan = stockfish?.fen === position ? (describeLine(position, [stockfish.uci])[0]?.san ?? null) : null;

  const point = (e: PointerEvent | FocusEvent) => {
    const move = (e.target as Element).closest<HTMLElement>("[data-moves]");
    const moves = move?.dataset.moves;
    if (!move || !moves || !root.current || stale) return setPointed(null);
    if (held?.moves === moves) return;
    const frame = root.current.getBoundingClientRect();
    const box = move.getBoundingClientRect();
    const place = placePreview(frame, { left: box.left - frame.left, top: box.top - frame.top, bottom: box.bottom - frame.top });
    setPointed({ moves, analysis, place });
  };

  const name = nameWith(engine, elo);
  const actions = useMemo(
    () => ({
      play: (ucis: string[]) => void boards.play(number, ...ucis),
      insert: (line: Line, ucis: string[]) => {
        const start = boardOf(number).path;
        if (!boards.play(number, ...ucis)) return;
        const added = boardOf(number);
        if (!lastComment(added)) boards.annotate(number, { comment: t("engine.source", { engine: name, depth: line.depth, score: formatScore(line) }) });
        boards.go(number, start);
        notify(t("engine.inserted"));
      },
    }),
    [number, name, language],
  );
  const toggle = useCallback((rank: number) => setOpen((now) => (now === rank ? null : rank)), []);
  const toggles = useMemo(() => Array.from({ length: 10 }, (_, i) => () => toggle(i + 1)), [toggle]);

  const rounded = (n: number) => compact(Number(n.toPrecision(2)));
  const last = lastMove(tree, path);
  const failed = running && error !== null;
  const depth = best && live.fen === fen && !failed ? best.depth : 0;
  const slow = engine.family === "lc0" && running && params.options?.slowNote !== false;
  const unavailable = !running && !current;

  return (
    <Panel>
      <div ref={root} className="relative flex min-h-0 flex-1 flex-col">
        <Toolbar className="@max-sm:gap-1.5 @max-sm:px-2">
          <Button aria-label={t(running ? "engine.stop" : "engine.start")} title={t(running ? "engine.stop" : "engine.start")} onClick={() => update({ running: !running })} className="@max-md:w-7 @max-md:px-0">
            {running ? <Square className="size-2.5! fill-current" /> : <Play className="fill-current" />}
            <span className="@max-md:hidden">{t(running ? "engine.stop" : "engine.start")}</span>
          </Button>
          <EngineSelect
            engines={engines}
            engine={engine.id}
            elo={params.elo}
            // A window that has only shown Maia so far knows neither a depth nor threads.
            onChange={(choice) => update({ ...(params.threads === undefined && engines.find((e) => e.id === choice.engine)?.kind === "search" && SEARCH), ...choice })}
          />
          {!human && (
            <span className="min-w-14 whitespace-nowrap @max-md:hidden" title={t(params.depth ? "engine.depthOf" : "engine.depthOpen", { depth: params.depth ?? 0 })}>
              {t("engine.depth", { depth: depth || "–" })}
              {params.depth && <span className="text-muted-foreground">/{params.depth}</span>}
            </span>
          )}
          <Select aria-label={t(human ? "engine.moveCount" : "engine.lineCount")} value={count} onChange={(e) => update({ lines: Number(e.target.value) })}>
            {withValue(LINES, count).map((n) => (
              <option key={n} value={n}>
                {t(human ? (n === 1 ? "engine.oneMove" : "engine.moves") : n === 1 ? "engine.oneLine" : "engine.lines", { count: n })}
              </option>
            ))}
          </Select>
          {!human && (
            <span className="flex shrink-0">
              <Button size="icon" variant="ghost" aria-pressed={threat} disabled={!opposite} aria-label={t("engine.threat")} title={t(opposite ? "engine.threat" : "engine.noThreat")} onClick={() => setThreatAt(threat ? null : position)}>
                <Swords />
              </Button>
              <Button size="icon" variant="ghost" aria-expanded={settings} aria-label={t("engine.settings")} title={t("engine.settings")} onClick={() => setSettings(!settings)} className="aria-expanded:bg-muted aria-expanded:text-foreground">
                <SlidersHorizontal />
              </Button>
            </span>
          )}
          <BoardSelect value={number} onChange={(board) => update({ board })} />
        </Toolbar>

        {settings && !human && (
          <div className="flex shrink-0 flex-wrap gap-x-4 gap-y-2 border-b border-border bg-muted px-2.5 py-2">
            <Setting label={t("engine.limit")} value={params.depth ?? ""} onChange={(value) => update({ depth: value ? Number(value) : undefined })}>
              {(params.depth ? withValue(DEPTHS, params.depth) : DEPTHS).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
              <option value="">{t("engine.unlimited")}</option>
            </Setting>
            <Setting label={t("engine.threads")} value={threads} onChange={(value) => update({ threads: Number(value) })}>
              {withValue(THREADS, threads).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Setting>
          </div>
        )}
        {human && <Strength engines={engines} engine={engine.id} elo={elo} onChange={update} className="shrink-0 border-b border-border px-2.5 py-1" />}

        {failed ? (
          <Message action={{ label: t("engine.restart"), run: restart }}>{t(`engine.error.${errorKind(error)}`, { engine: name, reason: error })}</Message>
        ) : outcome ? (
          <Message>
            <strong className="block text-[15px] font-semibold text-foreground">{t(`engine.${outcome}`)}</strong>
            {t("engine.finished")}
          </Message>
        ) : unavailable ? (
          <Message action={{ label: t("engine.start"), run: () => update({ running: true }) }}>{t("engine.stopped", { engine: name })}</Message>
        ) : (
          <div
            className="flex min-h-0 flex-1 flex-col overflow-y-auto"
            onPointerMove={(e) => (e.movementX || e.movementY) && point(e)}
            onPointerLeave={() => setPointed(null)}
            onFocus={(e) => e.target.matches(":focus-visible") && point(e)}
            onBlur={() => setPointed(null)}
            onKeyDown={moveFocus}
            // Keeps the arrow keys on the board after a click.
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              const moves = (e.target as Element).closest<HTMLElement>("[data-moves]")?.dataset.moves;
              if (!moves || stale || threat) return;
              setPointed(null);
              boards.play(number, ...moves.split(" "));
            }}
          >
            {threat && (
              <p className="flex shrink-0 items-center gap-2 border-b border-border bg-muted px-2.5 py-1.5">
                <Swords className="size-3.5 shrink-0" />
                {t(boardInfo(position).turn === "white" ? "engine.blackThreatens" : "engine.whiteThreatens")}
              </p>
            )}
            <div inert={stale} className={stale ? "opacity-45 transition-opacity delay-150 duration-150" : undefined}>
              {human ? (
                <HumanMoves fen={analysis.fen || position} chances={chances} count={count} rows={Math.min(count, legal)} best={stale ? null : bestSan} />
              ) : (
                <ol aria-label={t("engine.variations")}>
                  {Array.from({ length: Math.min(count, stale && lines.length ? count : legal) }, (_, i) => (
                    <LineRow key={i} fen={analysis.fen || fen} line={lines[i]} open={open === i + 1} actions={threat || stale ? undefined : actions} onOpen={toggles[i] as () => void} />
                  ))}
                </ol>
              )}
            </div>
          </div>
        )}

        {human && stockfish && !outcome && !error && running && <Comparison chances={stale ? [] : chances} best={bestSan} />}
        {slow && !error && !outcome && (
          <p className="flex shrink-0 items-start gap-2 border-t border-border px-2.5 py-1.5 text-muted-foreground">
            <span className="flex-1">{t("engine.slow")}</span>
            <button
              type="button"
              aria-label={t("common.close")}
              title={t("common.close")}
              className="grid size-4.5 cursor-pointer place-items-center rounded outline-none hover:bg-border hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => update({ options: { ...params.options, slowNote: false } })}
            >
              <X className="size-3" />
            </button>
          </p>
        )}

        <Footer className="gap-3 whitespace-nowrap">
          <span className="min-w-0 flex-1 truncate">
            {held ? (
              t("engine.held")
            ) : running && !ready && !error && !outcome ? (
              loading === null ? t("engine.loading", { engine: name }) : t("engine.download", { engine: name, percent: Math.floor(loading * 100) })
            ) : last ? (
              <>
                {t("engine.after")} {last.label}
                <San san={last.san} />
              </>
            ) : (
              t(tree.start === START_FEN ? "engine.startPosition" : "engine.setUp")
            )}
          </span>
          {live.device && running && !failed && (
            <span className="max-w-32 truncate @max-md:hidden" title={t("engine.deviceHint", { device: live.device })}>
              {live.device}
            </span>
          )}
          {human ? (
            <span className="@max-sm:hidden" title={t("engine.humanHint")}>
              {t("engine.humanNote")}
            </span>
          ) : (
            best &&
            current &&
            !failed &&
            !outcome && (
              <>
                <Trace trace={live.trace} family={engine.family} />
                <span className="@md:hidden">{t("engine.depth", { depth })}</span>
                {best.nodes !== null && <span className="@max-md:hidden">{t("engine.nodes", { count: rounded(best.nodes) })}</span>}
                {best.nps !== null && <span className="@max-xs:hidden">{t("engine.speed", { count: rounded(best.nps) })}</span>}
                {live.threads > 0 && !live.device && (
                  <span className={live.threads < threads ? undefined : "@max-lg:hidden"} title={live.threads < threads ? t("engine.fewerThreads") : undefined}>
                    {live.threads < threads ? t("engine.threadsOf", { count: num(live.threads), wanted: threads }) : t(threads === 1 ? "engine.oneThread" : "engine.threadCount", { count: threads })}
                  </span>
                )}
              </>
            )
          )}
          <span role="status" className="sr-only">
            {busy ? t("engine.busy") : running && ready ? t("engine.done") : ""}
          </span>
        </Footer>

        {held && (
          <div aria-hidden="true" className="pointer-events-none absolute z-10 overflow-hidden rounded-md shadow-[0_6px_24px_#1a020566] ring-1 ring-border animate-in fade-in-0 duration-150" style={{ left: held.place.left, top: held.place.top, width: held.place.size, height: held.place.size }}>
            <Preview fen={fen} moves={held.moves} flipped={flipped} />
          </div>
        )}
      </div>
    </Panel>
  );
}

const lastComment = ({ tree, path }: ReturnType<typeof boardOf>) => {
  let list = tree.children;
  let comment = "";
  for (const i of path) {
    comment = list[i]?.comment ?? "";
    list = list[i]?.children ?? [];
  }
  return comment;
};

function Preview({ fen, moves, flipped }: { fen: string; moves: string; flipped: boolean }) {
  const list = moves.split(" ");
  const after = useMemo(() => fenAfter(fen, moves.split(" ")), [fen, moves]);
  return <MiniBoard fen={after} flipped={flipped} lastMove={list.at(-1)} />;
}

function Setting({ label, value, onChange, children }: { label: string; value: string | number; onChange: (value: string) => void; children: ReactNode }) {
  return (
    <label className="flex items-center gap-2">
      <span className="text-muted-foreground">{label}</span>
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </Select>
    </label>
  );
}
