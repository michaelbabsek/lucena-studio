import { type KeyboardEvent, type PointerEvent, useState } from "react";
import { cn } from "@/lib/cn";
import { openGame } from "@/lib/actions";
import { type Length, type PlayerGame, type RatingPoint, dayNumber, scoreOf, ticks } from "./players-data";
import { COLOURS, RESULTS, Tip, focus, useFormat } from "./players-parts";

export interface Series {
  key: string;
  label: string;
  points: RatingPoint[];
}

/** One line is the subject, the others are grey context. Steps, because a rating holds until the next one is known. */
export function RatingChart({ series, active, onDay }: { series: Series[]; active: string | undefined; onDay?: (date: string) => void }) {
  const { t, date, language } = useFormat();
  const [at, setAt] = useState<number | null>(null);
  const days = [...new Set(series.flatMap((s) => s.points.map((p) => p.date)))].sort();
  const first = dayNumber(days[0] ?? "");
  const span = Math.max(1, dayNumber(days.at(-1) ?? "") - first);
  const elos = series.flatMap((s) => s.points.map((p) => p.elo));
  const scale = ticks(Math.min(...elos), Math.max(...elos));
  const low = scale[0] as number;
  const high = scale.at(-1) as number;
  const x = (iso: string) => (dayNumber(iso) - first) / span;
  const y = (elo: number) => 1 - (elo - low) / (high - low);
  const ordered = [...series].sort((a, b) => Number(a.key === active) - Number(b.key === active));
  const day = at === null ? undefined : days[at];
  const known = (s: Series, iso: string) => s.points.findLast((p) => p.date <= iso);

  const move = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const share = (e.clientX - box.left) / box.width;
    let best = 0;
    for (let i = 1; i < days.length; i++) if (Math.abs(x(days[i] as string) - share) < Math.abs(x(days[best] as string) - share)) best = i;
    setAt(best);
  };
  const key = (e: KeyboardEvent) => {
    const now = at ?? days.length - 1;
    const next = { ArrowLeft: now - 1, ArrowRight: now + 1, Home: 0, End: days.length - 1 }[e.key];
    if (next !== undefined) {
      e.preventDefault();
      setAt(Math.min(days.length - 1, Math.max(0, next)));
    } else if (e.key === "Enter" && day) onDay?.(day);
  };
  const labels = span > 900 ? { year: "numeric" as const } : { month: "short" as const, year: "2-digit" as const };
  const axis = [0, 0.25, 0.5, 0.75, 1].map((share) => new Date((first + share * span) * 86_400_000).toLocaleDateString(language, span < 100 ? { day: "numeric", month: "short", timeZone: "UTC" } : { ...labels, timeZone: "UTC" }));
  const readout = day
    ? ordered
        .toReversed()
        .map((s) => ({ s, p: known(s, day) }))
        .filter((r) => r.p)
    : [];

  return (
    <div className="grid grid-cols-[34px_1fr] gap-x-2">
      <div className="relative h-44 text-xs text-muted-foreground">
        {scale.map((v) => (
          <span key={v} className="absolute right-0 -translate-y-1/2" style={{ top: `${y(v) * 100}%` }}>
            {v}
          </span>
        ))}
      </div>
      <div
        tabIndex={0}
        role="slider"
        aria-label={t("players.rating")}
        aria-valuemin={0}
        aria-valuemax={days.length - 1}
        aria-valuenow={at ?? days.length - 1}
        aria-valuetext={day ? `${date(day)}: ${readout.map((r) => `${r.s.label} ${r.p?.elo}`).join(", ")}` : undefined}
        className={cn("relative h-44 rounded-sm", onDay && "cursor-pointer", focus)}
        onPointerMove={move}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={key}
        onClick={() => day && onDay?.(day)}
      >
        <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden="true">
          {scale.map((v) => (
            <line key={v} x1="0" x2="1000" y1={y(v) * 1000} y2={y(v) * 1000} stroke="var(--border)" vectorEffect="non-scaling-stroke" opacity={0.7} />
          ))}
          {ordered.map((s) => (
            <path
              key={s.key}
              d={s.points.map((p, i) => (i ? `H${x(p.date) * 1000}V${y(p.elo) * 1000}` : `M${x(p.date) * 1000},${y(p.elo) * 1000}`)).join("")}
              fill="none"
              stroke={s.key === active ? "var(--primary)" : "color-mix(in srgb, var(--muted-foreground) 60%, var(--card))"}
              strokeWidth={s.key === active ? 2 : 1.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {day && <line x1={x(day) * 1000} x2={x(day) * 1000} y1="0" y2="1000" stroke="var(--muted-foreground)" vectorEffect="non-scaling-stroke" />}
        </svg>
        {ordered.map((s) => {
          const p = day ? known(s, day) : s.points.at(-1);
          return p && <span key={s.key} className={cn("absolute size-2 -translate-1/2 rounded-full ring-2 ring-card", s.key === active ? "bg-primary" : "bg-muted-foreground")} style={{ left: `${Math.min(x(day ?? p.date), x(s.points.at(-1)?.date ?? p.date)) * 100}%`, top: `${y(p.elo) * 100}%` }} />;
        })}
        {day && (
          <Tip at={x(day)} className="bottom-full mb-1">
            <span className="text-muted-foreground">{date(day)}</span>
            {readout.map(({ s, p }) => (
              <span key={s.key} className="flex items-center gap-1.5">
                <span className={cn("h-0.5 w-3", s.key === active ? "bg-primary" : "bg-muted-foreground")} />
                <strong>{p?.elo}</strong>
                <span className="text-muted-foreground">{s.label}</span>
              </span>
            ))}
          </Tip>
        )}
      </div>
      <div className="col-start-2 mt-1 flex justify-between text-xs text-muted-foreground">
        {axis.map((label, i) => (
          <span key={i} className={cn(i % 2 && "hidden @md:block")}>
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

export function LengthChart({ lengths, onPick }: { lengths: Length[]; onPick: (l: Length) => void }) {
  const { t, percent, counts, total } = useFormat();
  const [over, setOver] = useState<number | null>(null);
  const max = Math.max(1, ...lengths.map((l) => l.games));
  const shown = over === null ? undefined : lengths[over];
  const name = (l: Length) => (l.to ? `${l.from}–${l.to}` : `> ${l.from - 1}`);
  return (
    <div className="relative" onPointerLeave={() => setOver(null)}>
      {shown && over !== null && (
        <Tip at={(over + 0.5) / lengths.length} className="bottom-full mb-1">
          <strong>{total(shown.games)}</strong> <span className="text-muted-foreground">{t("players.inMoves", { range: name(shown) })}</span>
          {shown.games > 0 && (
            <span className="block">
              {counts(shown)} · {percent(scoreOf(shown))}
            </span>
          )}
        </Tip>
      )}
      <div className="flex h-32 border-b @3xl:h-52 border-border">
        {lengths.map((l, i) => (
          <button
            key={l.from}
            type="button"
            disabled={!l.games}
            aria-label={`${t("players.inMoves", { range: name(l) })}: ${counts(l)}`}
            onPointerEnter={() => setOver(i)}
            onFocus={() => setOver(i)}
            onBlur={() => setOver(null)}
            onClick={() => onPick(l)}
            className={cn("group flex h-full flex-1 cursor-pointer items-end justify-center rounded-t-sm hover:bg-muted disabled:cursor-default", focus)}
          >
            <span className="flex w-3/5 max-w-6 flex-col gap-0.5 overflow-hidden rounded-t-[4px]" style={{ height: `${(l.games / max) * 100}%` }}>
              {RESULTS.map((r) => l[r] > 0 && <span key={r} style={{ flex: l[r], background: COLOURS[r].fill }} />)}
            </span>
          </button>
        ))}
      </div>
      <div className="mt-1 flex text-center text-xs text-muted-foreground">
        {lengths.map((l) => (
          <span key={l.from} className="flex-1">
            <span className="@xl:hidden">{l.to ?? `>${l.from - 1}`}</span>
            <span className="hidden @xl:inline">{name(l)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Latest games, newest at the right: wins stand up, losses hang down, draws lie on the line. */
export function FormStrip({ source, games }: { source: string; games: PlayerGame[] }) {
  const { t, date, result } = useFormat();
  const [over, setOver] = useState<number | null>(null);
  const row = games.toReversed();
  const shown = over === null ? undefined : row[over];
  return (
    <div className="relative" style={{ maxWidth: row.length * 40 }} onPointerLeave={() => setOver(null)}>
      {shown && over !== null && (
        <Tip at={(over + 0.5) / row.length} className="bottom-full mb-1">
          <strong>{result(shown.outcome)}</strong> {t(shown.white ? "players.asWhiteAgainst" : "players.asBlackAgainst", { name: shown.opponent })} <span className="text-muted-foreground">{shown.opponentElo ?? ""}</span>
          <span className="block text-muted-foreground">
            {date(shown.date)}
            {shown.opening && ` · ${shown.opening}`}
          </span>
        </Tip>
      )}
      <div className="relative flex h-12">
        <span className="absolute inset-x-0 top-1/2 h-px bg-border" />
        {row.map((g, i) => (
          <button
            key={g.id}
            type="button"
            aria-label={`${date(g.date)}, ${result(g.outcome)}, ${g.opponent}`}
            onPointerEnter={() => setOver(i)}
            onFocus={() => setOver(i)}
            onBlur={() => setOver(null)}
            onClick={() => void openGame(source, g.id)}
            className={cn("relative flex h-full flex-1 cursor-pointer justify-center rounded-sm hover:bg-muted", focus)}
          >
            <span
              className={cn("absolute w-3/5 max-w-3 rounded-[2px]", g.outcome === "win" ? "top-0.5 bottom-1/2" : g.outcome === "loss" ? "top-1/2 bottom-0.5" : "top-1/2 h-1.5 -translate-y-1/2")}
              style={{ background: g.outcome === "open" ? "var(--muted-foreground)" : COLOURS[g.outcome].fill }}
            />
          </button>
        ))}
      </div>
    </div>
  );
}
