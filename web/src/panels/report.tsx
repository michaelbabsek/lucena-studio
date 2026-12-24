import { ChevronRight, CornerDownRight, ListPlus, Play, Square } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { openGame } from "@/lib/actions";
import { cn } from "@/lib/cn";
import { useSources } from "@/lib/data";
import { type MoveNode, type Path, type Tree, describeLine, header, play, updateNode } from "@/lib/game";
import { type Key, useI18n } from "@/lib/i18n";
import { boardOf, boards, notify, state, useBoard } from "@/lib/state";
import { Button } from "@/ui/button";
import { Chip } from "@/ui/chip";
import { Select } from "@/ui/field";
import { San } from "@/ui/san";
import { EvaluationCurve } from "./report-curve";
import { type Book, useBook, useLines, useMainline, useReport } from "./report-data";
import { type Colour, PHASES, QUALITIES, type Quality, SYMBOLS, type Summary, type Verdict, expected, judge, phaseStarts, summarise, turnOf } from "./report-score";
import { BoardSelect, Message, Panel, Toolbar } from "./shared";
import type { PanelProps } from "./types";

const BOOK = "broadcasts";
const DEPTHS = [12, 14, 18, 22];
const mainPath = (plies: number): Path => Array.from({ length: plies }, () => 0);
const isTurningPoint = (v: Verdict | null): v is Verdict => v !== null && (v.quality === "mistake" || v.quality === "blunder");

/** Changes the notation without moving the board. */
function edit(id: number, change: (tree: Tree) => Tree) {
  const board = boardOf(id);
  const tree = change(board.tree);
  if (tree !== board.tree) state.set((s) => ({ boards: { ...s.boards, [id]: { ...board, tree, dirty: true } } }));
}

const numberOf = (before: string) => `${before.split(" ")[5] ?? 1}${turnOf(before) === "white" ? "." : "…"}`;

function Move({ before, san, symbol = "" }: { before: string; san: string; symbol?: string }) {
  return (
    <span className="whitespace-nowrap">
      {numberOf(before)}
      <San san={san} />
      {symbol}
    </span>
  );
}

function Line({ fen, moves }: { fen: string; moves: string[] }) {
  return describeLine(fen, moves).map((m, i) => (
    <span key={i} className="whitespace-nowrap">
      {m.label}
      <San san={m.san} />{" "}
    </span>
  ));
}

export default function ReportPanel({ params, update }: PanelProps) {
  const { t } = useI18n();
  const id = params.board ?? 1;
  const depth = params.depth ?? 14;
  const board = useBoard(id);
  const { tree, path } = board;
  const mainline = useMainline(tree);
  const { moves } = mainline;
  const { evaluations, fens, running, error, run, stop } = useReport(mainline, tree.start, depth);
  const source = useSources().data?.find((s) => s.id === BOOK);
  const book = useBook(mainline, source?.id).data;

  // In a variation the curve stays at the move where it branches off.
  const branch = path.findIndex((i) => i > 0);
  const current = branch < 0 ? path.length : branch;
  const starts = useMemo(() => phaseStarts(fens), [fens]);
  const verdicts = useMemo(() => judge(moves, tree.start, evaluations), [moves, tree.start, evaluations]);
  const summary = useMemo(() => summarise(verdicts, evaluations, tree.start, starts), [verdicts, evaluations, tree.start, starts]);
  const points = useMemo(() => evaluations.map((e, i) => e && expected(e, turnOf(fens[i] as string))), [evaluations, fens]);
  const turning = verdicts.filter(isTurningPoint);

  const done = evaluations.filter((e) => e !== null).length;
  const complete = done === evaluations.length;
  // A clean game still has moves worth a look.
  const listed = turning.length || !complete ? turning : verdicts.filter((v) => v?.quality === "inaccuracy") as Verdict[];
  const go = (ply: number) => {
    boards.go(id, mainPath(ply));
    boards.activate(id);
  };
  const names: Record<Colour, string> = { white: header(tree, "White") || t("common.white"), black: header(tree, "Black") || t("common.black") };

  const addSymbols = () => {
    let count = 0;
    edit(id, (old) =>
      verdicts.reduce((now, v) => {
        const symbol = v && SYMBOLS[v.quality];
        const nags = v && moves[v.ply - 1]?.nags;
        // Symbols 1 to 6 rate the move; an existing one is the opinion of the user or the annotator.
        if (!symbol || !nags || nags.some((n) => n >= 1 && n <= 6)) return now;
        count++;
        return updateNode(now, mainPath(v.ply), { nags: [symbol.nag, ...nags] });
      }, old),
    );
    notify(count ? t("report.symbolsAdded", { count }) : t("report.symbolsNone"));
  };

  const label = (i: number) => {
    const move = moves[i - 1];
    if (!move) return { text: t("report.startPosition") };
    const before = fens[i - 1] as string;
    const verdict = verdicts[i - 1];
    const symbol = (verdict && SYMBOLS[verdict.quality]?.text) ?? "";
    return { text: `${numberOf(before)}${move.san}${symbol}`, node: <Move before={before} san={move.san} symbol={symbol} /> };
  };

  if (!moves.length)
    return (
      <Panel>
        <Toolbar>
          <BoardSelect value={id} onChange={(n) => update({ board: n })} />
        </Toolbar>
        <Message>{t("report.empty", { board: id })}</Message>
      </Panel>
    );

  return (
    <Panel>
      <Toolbar>
        {running ? (
          <Button onClick={stop}>
            <Square aria-hidden="true" />
            {t("report.stop")}
          </Button>
        ) : (
          !complete && (
            <Button variant="default" onClick={run}>
              <Play aria-hidden="true" />
              {t(done > 1 ? "report.continue" : "report.analyse")}
            </Button>
          )
        )}
        {running ? (
          <span role="progressbar" aria-label={t("report.analyse")} aria-valuemin={0} aria-valuemax={evaluations.length} aria-valuenow={done} className="text-muted-foreground">
            {t("report.progress", { done, total: evaluations.length })}
          </span>
        ) : (
          <Select aria-label={t("report.depth")} value={depth} onChange={(e) => update({ depth: Number(e.target.value) })}>
            {[...new Set([...DEPTHS, depth])]
              .sort((a, b) => a - b)
              .map((d) => (
                <option key={d} value={d}>
                  {t("report.depthOption", { depth: d })}
                </option>
              ))}
          </Select>
        )}
        {complete && (
          <Button variant="ghost" onClick={addSymbols} title={t("report.symbolsHint")} aria-label={t("report.symbols")}>
            <ListPlus aria-hidden="true" />
            <span className="hidden @md:inline">{t("report.symbols")}</span>
          </Button>
        )}
        <BoardSelect value={id} onChange={(n) => update({ board: n })} />
      </Toolbar>
      {error && (
        <p role="alert" className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-destructive">
          {t("common.failed", { reason: error })}
          <Button size="small" onClick={run}>
            {t("common.retry")}
          </Button>
        </p>
      )}
      <div className="@container-size flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-col px-3 pt-3 pb-1 [@container_(height<150px)]:h-full [@container_(height<150px)]:py-2">
          <EvaluationCurve
            className="h-[clamp(64px,34cqh,168px)] shrink-0 [@container_(height<150px)]:h-auto [@container_(height<150px)]:min-h-0 [@container_(height<150px)]:flex-1"
            points={points}
            current={current}
            onSelect={go}
            label={label}
            marks={turning.map((v) => ({ index: v.ply, severe: v.quality === "blunder" }))}
            dividers={[starts.middlegame, starts.endgame].filter((n) => n !== null)}
          />
          <Phases starts={starts} plies={moves.length} known={book && (book.ply ?? moves.length)} title={source?.name} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 [@container_(height<150px)]:hidden">
          <div className="grid gap-x-7 gap-y-4 pt-2 @2xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <div className="grid content-start gap-4">
              {done > 1 ? (
                <Players
                  names={names}
                  summary={summary}
                  onNext={(colour, quality) => {
                    const same = verdicts.filter((v) => v?.colour === colour && v.quality === quality);
                    const next = same.find((v) => v && v.ply > current) ?? same[0];
                    if (next) go(next.ply);
                  }}
                />
              ) : (
                <p className="max-w-[52ch] text-muted-foreground">{t("report.intro")}</p>
              )}
              {book && source && <Leaving book={book} source={source.name} moves={moves} fens={fens} onGo={go} />}
            </div>
            {(listed.length > 0 || (complete && done > 1)) && (
              <section>
                <h3 className="heading pb-1">{t("report.turningPoints")}</h3>
                {complete && turning.length === 0 && <p className="pb-1 text-muted-foreground">{t(listed.length ? "report.onlyInaccuracies" : "report.noTurningPoints")}</p>}
                {listed.length > 0 && (
                  <ul className="-mx-2">
                    {listed.map((v) => (
                      <TurningPoint
                        key={v.ply}
                        verdict={v}
                        move={moves[v.ply - 1] as MoveNode}
                        before={fens[v.ply - 1] as string}
                        selected={path.length === v.ply && branch < 0 && !running}
                        depth={depth}
                        onSelect={() => go(v.ply)}
                        board={id}
                      />
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
        </div>
      </div>
    </Panel>
  );
}

/** Names the parts of the game below the curve; the blue line shows how far the database knows it. */
function Phases({ starts, plies, known, title }: { starts: ReturnType<typeof phaseStarts>; plies: number; known: number | undefined; title: string | undefined }) {
  const { t } = useI18n();
  const from = { opening: 0, middlegame: starts.middlegame, endgame: starts.endgame };
  const present = PHASES.filter((p) => from[p] !== null && (p !== "opening" || (starts.middlegame ?? starts.endgame) !== 0));
  return (
    <div className="relative mt-1 h-5 shrink-0 text-[11px] leading-5 text-muted-foreground [@container_(height<150px)]:hidden">
      {known ? <i title={title} className="absolute top-0 left-0 h-[3px] rounded-full bg-(--data-masters)" style={{ width: `${(known / plies) * 100}%` }} /> : null}
      {present.map((phase, i) => {
        const start = from[phase] ?? 0;
        const next = present[i + 1];
        const end = next ? (from[next] ?? plies) : plies;
        const width = ((end - start) / plies) * 100;
        return (
          <span key={phase} title={t(`report.${phase}`)} className="absolute top-0.5 truncate pr-1" style={{ left: `${(start / plies) * 100}%`, width: `${width}%` }}>
            {width > 14 && t(`report.${phase}`)}
          </span>
        );
      })}
    </div>
  );
}

const Swatch = ({ colour }: { colour: Colour }) => (
  <i aria-hidden="true" className={cn("inline-block size-2.5 shrink-0 rounded-[3px] border border-muted-foreground/60", colour === "white" ? "bg-(--win)" : "bg-(--loss)")} />
);

function Players({ names, summary, onNext }: { names: Record<Colour, string>; summary: Record<Colour, Summary>; onNext: (colour: Colour, quality: Quality) => void }) {
  const { t, language } = useI18n();
  const colours: Colour[] = ["white", "black"];
  const decimal = (n: number | null) => (n === null ? "–" : n.toLocaleString(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
  const row = (label: ReactNode, cell: (c: Colour) => ReactNode, options: { title?: string; className?: string } = {}) => (
    <tr className={options.className}>
      <th scope="row" title={options.title} className="truncate py-[3px] pr-2 text-left font-normal text-muted-foreground">
        {label}
      </th>
      {colours.map((c) => (
        <td key={c} className="py-[3px] pl-2 text-right">
          {cell(c)}
        </td>
      ))}
    </tr>
  );
  return (
    <section>
      <table className="w-full table-fixed" aria-label={t("report.summary")}>
        <thead>
          <tr>
            <td className="w-[36%]" />
            {colours.map((c) => (
              <th key={c} scope="col" title={names[c]} className="pl-2 font-semibold">
                <span className="flex items-center justify-end gap-1.5">
                  <Swatch colour={c} />
                  <span className="truncate">{names[c].split(",")[0]}</span>
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {row(t("report.accuracy"), (c) => <span className="font-display text-[22px] leading-7 font-semibold">{decimal(summary[c].accuracy)}</span>, { title: t("report.accuracyHint") })}
          {QUALITIES.map((q) => (
            <tr key={q}>
              <th scope="row" className="truncate py-[3px] pr-2 text-left font-normal text-muted-foreground">
                {t(`report.${q}`)}
                {SYMBOLS[q] && <span className="pl-1.5 font-semibold text-foreground">{SYMBOLS[q].text}</span>}
              </th>
              {colours.map((c) => {
                const n = summary[c].counts[q];
                return (
                  <td key={c} className="pl-2 text-right">
                    {n ? (
                      <button
                        type="button"
                        aria-label={`${n}, ${t("report.showNext", { player: names[c], quality: t(`report.${q}`) })}`}
                        title={t("report.showNext", { player: names[c], quality: t(`report.${q}`) })}
                        onClick={() => onNext(c, q)}
                        className="-mr-1.5 cursor-pointer rounded-[5px] px-1.5 py-[3px] font-semibold outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {n}
                      </button>
                    ) : (
                      <span className="text-muted-foreground">0</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
          {row(t("report.loss"), (c) => <b className="font-semibold">{decimal(summary[c].loss)}</b>, { title: t("report.lossHint"), className: "border-t border-border" })}
          {PHASES.filter((p) => summary.white.phases[p] !== null || summary.black.phases[p] !== null).map((p) => (
            <tr key={p} className="text-muted-foreground">
              <th scope="row" className="truncate py-[3px] pr-2 pl-3 text-left font-normal">
                {t(`report.${p}`)}
              </th>
              {colours.map((c) => (
                <td key={c} className="py-[3px] pl-2 text-right">
                  {decimal(summary[c].phases[p])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

interface TurningPointProps {
  verdict: Verdict;
  move: MoveNode;
  before: string;
  selected: boolean;
  depth: number;
  board: number;
  onSelect: () => void;
}

function TurningPoint({ verdict, move, before, selected, depth, board, onSelect }: TurningPointProps) {
  const { t } = useI18n();
  const [best] = verdict.best ? describeLine(before, [verdict.best]) : [];
  return (
    <li className={cn("rounded-md", selected && "bg-selected")}>
      <button
        type="button"
        aria-expanded={selected}
        onClick={onSelect}
        className="flex w-full cursor-pointer items-baseline gap-2 rounded-md px-2 py-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-expanded:hover:bg-transparent"
      >
        <Swatch colour={verdict.colour} />
        <span className="min-w-0 flex-1">
          <b className="font-semibold">
            <Move before={before} san={move.san} symbol={SYMBOLS[verdict.quality]?.text} />
          </b>{" "}
          {t("report.gaveAway", { points: Math.round(verdict.loss) })}{" "}
          {best && (
            <span className="text-muted-foreground">
              {t("report.better")}{" "}
              <span className="text-foreground">
                <Move before={before} san={best.san} />
              </span>
            </span>
          )}
        </span>
        <ChevronRight aria-hidden="true" className={cn("size-3.5 shrink-0 self-center text-muted-foreground transition-transform", selected && "rotate-90")} />
      </button>
      {selected && <Explanation verdict={verdict} move={move} before={before} depth={depth} board={board} />}
    </li>
  );
}

function Explanation({ verdict, move, before, depth, board }: Omit<TurningPointProps, "selected" | "onSelect">) {
  const { t } = useI18n();
  const { data, error } = useLines(before, move, verdict.best, depth);
  const parent = mainPath(verdict.ply - 1);
  const inserted = play(useBoard(board).tree, parent, verdict.best ?? "");
  const known = inserted && inserted.tree === boardOf(board).tree;

  const insert = () => {
    edit(board, (tree) => {
      let now = { tree, path: parent };
      for (const uci of data?.better ?? []) now = play(now.tree, now.path, uci) ?? now;
      return now.tree;
    });
    show();
  };
  const show = () => {
    const target = play(boardOf(board).tree, parent, verdict.best ?? "");
    if (target) boards.go(board, target.path);
  };

  if (error) return <p className="px-2 pb-2 pl-6.5 text-destructive">{t("common.failed", { reason: error.message })}</p>;
  if (!data) return <p className="px-2 pb-2 pl-6.5 text-muted-foreground">{t("report.calculating")}</p>;
  return (
    <div className="grid justify-items-start gap-1.5 px-2 pb-2.5 pl-6.5">
      {data.refutation.length > 0 && (
        <p>
          <span className="text-muted-foreground">{t("report.refutation")}</span> <Line fen={move.fen} moves={data.refutation} />
        </p>
      )}
      {data.better.length > 0 && (
        <>
          <p>
            <span className="text-muted-foreground">{t("report.better")}</span> <Line fen={before} moves={data.better} />
          </p>
          <Button size="small" onClick={known ? show : insert}>
            <CornerDownRight aria-hidden="true" />
            {t(known ? "report.inserted" : "report.insert")}
          </Button>
        </>
      )}
    </div>
  );
}

function Leaving({ book, source, moves, fens, onGo }: { book: Book; source: string; moves: MoveNode[]; fens: string[]; onGo: (ply: number) => void }) {
  const { t, num, date } = useI18n();
  const { ply, games, alternative, latest } = book;
  if (ply === null) return <p className="text-muted-foreground">{t("report.bookAll", { source })}</p>;
  const move = moves[ply];
  const before = fens[ply];
  if (!move || !before) return null;
  const text: Key = games === 0 ? "report.bookFirst" : games === 1 ? "report.bookLeftOne" : "report.bookLeft";
  // The move is a button inside the sentence, so the text is split at its place.
  const [start, end] = t(text, { move: "\u0000", games: num(games), source }).split("\u0000");
  const [usual] = alternative ? describeLine(before, [alternative.uci]) : [];
  return (
    <section>
      <h3 className="heading flex items-center gap-1.5 pb-1">
        <Chip kind={BOOK} />
        {t("report.book")}
      </h3>
      <p>
        {start}
        <button type="button" onClick={() => onGo(ply + 1)} className="cursor-pointer rounded-[3px] font-semibold underline decoration-muted-foreground/50 underline-offset-3 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <Move before={before} san={move.san} />
        </button>
        {end}
      </p>
      {usual && alternative && (
        <p className="text-muted-foreground">
          {t("report.usually")}{" "}
          <b className="font-semibold text-foreground">
            <Move before={before} san={usual.san} />
          </b>{" "}
          ({alternative.games === 1 ? t("report.once") : t("report.times", { count: alternative.games })})
        </p>
      )}
      {latest && (
        <p className="text-muted-foreground">
          {t("report.latest")}{" "}
          <button
            type="button"
            title={t("report.openLatest")}
            onClick={() => void openGame(BOOK, latest.id, { newBoard: true, ply })}
            className="cursor-pointer rounded-[3px] text-left text-foreground underline decoration-muted-foreground/50 underline-offset-3 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {latest.white} – {latest.black}
          </button>
          {latest.date && `, ${date(latest.date)}`}
        </p>
      )}
    </section>
  );
}
