import { type ReactNode, useState } from "react";
import { cn } from "@/lib/cn";
import { openGame } from "@/lib/actions";
import { useI18n } from "@/lib/i18n";
import { type Outcome, type PlayerGame, type Tally, telling } from "./players-data";

/** Results from the player's side. Checked with the palette validator; the neutral draw keeps win and loss apart. */
export const COLOURS = {
  win: { fill: "light-dark(#1d6b4f, #4da27c)", ink: "light-dark(#ffffff, #1a0205)" },
  draw: { fill: "light-dark(#c9b6ab, #7b5a5a)", ink: "light-dark(#2a0a0e, #f3ecdf)" },
  loss: { fill: "light-dark(#a3231b, #d4675a)", ink: "light-dark(#ffffff, #1a0205)" },
};
export type Result = keyof typeof COLOURS;
export const RESULTS: Result[] = ["win", "draw", "loss"];

export const focus = "outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function useFormat() {
  const i18n = useI18n();
  const { language, t, date } = i18n;
  const percent = (share: number | null) => (share === null ? "–" : share.toLocaleString(language, { style: "percent" }));
  /** Difference to the expected score in percentage points. */
  const gain = (share: number) => Math.round(share * 100).toLocaleString(language, { signDisplay: "exceptZero" }).replace("-", "−");
  const result = (o: Outcome) => t(`players.${o}`);
  const counts = (x: Pick<Tally, Result>) => RESULTS.map((r) => t(`players.count.${r}`, { count: x[r] })).join(", ");
  const span = (from: string, to: string) => (from === to || !from ? date(to) : `${date(from)} – ${date(to)}`);
  const total = (n: number) => (n === 1 ? t("players.oneGame") : t("common.total", { count: n }));
  const opponents = (n: number) => (n === 1 ? t("players.oneOpponent") : t("players.opponentsHint", { count: n }));
  const moves = (n: number) => (n === 1 ? t("players.oneMove") : t("players.moves", { count: n }));
  return { ...i18n, total, opponents, moves, percent, gain, result, counts, span };
}

/** A block of the page: heading, optional hint, and for charts a switch to the same numbers as a table. */
export function Section({ title, hint, table, className, children }: { title: string; hint?: ReactNode; table?: ReactNode; className?: string; children: ReactNode }) {
  const { t } = useI18n();
  const [asTable, setAsTable] = useState(false);
  return (
    <section className={cn("min-w-0", className)}>
      <header className="mb-2 flex min-h-6 flex-wrap items-center gap-x-2">
        <h3 className="heading whitespace-nowrap">{title}</h3>
        {hint && <span className="min-w-0 text-xs text-muted-foreground">{hint}</span>}
        {table && (
          <button type="button" aria-pressed={asTable} onClick={() => setAsTable(!asTable)} className={cn("ml-auto cursor-pointer rounded-sm px-1.5 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline", focus)}>
            {t(asTable ? "players.asChart" : "players.asTable")}
          </button>
        )}
      </header>
      {asTable ? table : children}
    </section>
  );
}

export function DataTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <div className="max-h-56 overflow-auto">
      <table className="w-full border-collapse">
        <thead className="sticky top-0 bg-card">
          <tr>
            {head.map((h, i) => (
              <th key={h} className={cn("heading px-1.5 py-1 text-right first:pl-0 last:pr-0", i === 0 && "text-left")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-border">
              {row.map((cell, j) => (
                <td key={j} className={cn("px-1.5 py-1 text-right first:pl-0 last:pr-0", j === 0 && "text-left")}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Thin bar for rows; the numbers stand beside it and in the title. */
export function ResultBar({ tally, className }: { tally: Pick<Tally, Result>; className?: string }) {
  const { counts } = useFormat();
  return (
    <span role="img" aria-label={counts(tally)} title={counts(tally)} className={cn("flex h-2 gap-0.5 overflow-hidden rounded-full", className)}>
      {RESULTS.map((r) => tally[r] > 0 && <span key={r} className="min-w-0.5" style={{ flex: tally[r], background: COLOURS[r].fill }} />)}
    </span>
  );
}

/** Tall bar with the counts inside; every part opens its games. */
export function ResultButtons({ tally, onPick }: { tally: Tally; onPick: (result: Result) => void }) {
  const { t } = useI18n();
  const total = tally.win + tally.draw + tally.loss;
  return (
    <span className="flex h-6 gap-0.5">
      {RESULTS.map((r) => {
        if (!tally[r]) return null;
        const label = t(`players.count.${r}`, { count: tally[r] });
        return (
          <button
            key={r}
            type="button"
            title={t("players.showThese", { what: label })}
            aria-label={t("players.showThese", { what: label })}
            onClick={() => onPick(r)}
            className={cn("min-w-1 cursor-pointer rounded-[4px] px-1.5 text-left text-xs font-semibold transition-[filter] hover:brightness-110", focus)}
            style={{ flex: tally[r], background: COLOURS[r].fill, color: COLOURS[r].ink }}
          >
            {tally[r] / total > 0.09 ? tally[r] : ""}
          </button>
        );
      })}
    </span>
  );
}

export function Legend() {
  const { t } = useI18n();
  return (
    <span className="flex gap-3 text-xs text-muted-foreground">
      {RESULTS.map((r) => (
        <span key={r} className="flex items-center gap-1.5">
          <span className="size-2 rounded-[2px]" style={{ background: COLOURS[r].fill }} />
          {t(`players.${r}`)}
        </span>
      ))}
    </span>
  );
}

/** Score compared with what the ratings predict. What may well be chance stays grey. */
export function Gain({ tally, className }: { tally: Tally; className?: string }) {
  const { t, gain, percent, total } = useFormat();
  if (tally.gain === null || tally.expected === null) return <span className={cn("text-muted-foreground", className)}>–</span>;
  const points = Math.round(tally.gain * 100);
  const sure = telling(tally);
  return (
    <span title={t("players.gainTitle", { expected: percent(tally.expected), gain: gain(tally.gain), games: total(tally.rated) })} className={cn(sure ? (points > 0 ? "font-semibold text-good" : "font-semibold text-destructive") : "text-muted-foreground", className)}>
      {gain(tally.gain)}
    </span>
  );
}

const MARK: Record<Outcome, string> = { win: "1", draw: "½", loss: "0", open: "*" };

export function Mark({ outcome }: { outcome: Outcome }) {
  const { result } = useFormat();
  const colours = outcome === "open" ? undefined : COLOURS[outcome];
  return (
    <span role="img" aria-label={result(outcome)} title={result(outcome)} className="grid size-[18px] shrink-0 place-items-center rounded-[4px] bg-muted text-[11px] font-bold leading-none" style={{ background: colours?.fill, color: colours?.ink }}>
      {MARK[outcome]}
    </span>
  );
}

/** Coloured square that says which side the player had. */
export function SideDot({ white }: { white: boolean }) {
  const { t } = useI18n();
  const label = t(white ? "common.white" : "common.black");
  return <span role="img" aria-label={label} title={label} className="size-2.5 shrink-0 rounded-full border border-muted-foreground" style={{ background: white ? "var(--win)" : "var(--loss)" }} />;
}

/** Games of one player; a click opens the game on the active board. */
export function GameList({ source, games, opponent = true, side = true }: { source: string; games: PlayerGame[]; opponent?: boolean; side?: boolean }) {
  const { date, moves } = useFormat();
  return (
    <ul className="@container">
      {games.map((g) => (
        <li key={g.id}>
          <button type="button" onClick={() => void openGame(source, g.id)} title={g.event} className={cn("flex w-full cursor-pointer items-center gap-2 rounded-sm px-1 py-1 text-left hover:bg-muted", focus)}>
            <Mark outcome={g.outcome} />
            {side && <SideDot white={g.white} />}
            {opponent && (
              <span className="min-w-0 flex-[2] truncate">
                {g.opponent} <span className="text-muted-foreground">{g.opponentElo ?? ""}</span>
              </span>
            )}
            <span className={cn("min-w-0 flex-[2] truncate text-muted-foreground", opponent && "hidden @lg:block")}>{g.opening ?? g.event}</span>
            <span className="hidden w-16 text-right text-muted-foreground @md:block">{moves(Math.ceil(g.plies / 2))}</span>
            <span className="w-24 shrink-0 text-right text-muted-foreground">{date(g.date)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Small tooltip inside the window: it stays within its box at both edges. */
export function Tip({ at, className, children }: { at: number; className?: string; children: ReactNode }) {
  return (
    <div role="status" className={cn("pointer-events-none absolute z-10 w-max max-w-full rounded-md border border-border bg-card px-2 py-1 text-xs shadow-md", className)} style={{ left: `${at * 100}%`, transform: `translateX(-${at * 100}%)` }}>
      {children}
    </div>
  );
}
