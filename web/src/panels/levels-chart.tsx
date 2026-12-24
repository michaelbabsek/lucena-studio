import { type KeyboardEvent, type PointerEvent, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { San } from "@/ui/san";
import { type Choice, type Mark, scale, spread } from "./levels-data";

/** Green is the engine's best move, red a mistake, everything else stays quiet. Checked for colour vision deficiency. */
export const COLOURS = { best: "var(--data-stockfish)", mistake: "light-dark(#a3231b, #d04b40)", other: "var(--muted-foreground)" };
export type Role = keyof typeof COLOURS;

export interface Row extends Choice {
  role: Role;
  mark: Mark;
  score: string;
  /** Played in the game on the board. */
  played: boolean;
}

export function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

/** Arrow keys on a focused chart move its marker and not the game on the board. */
export function arrow(e: KeyboardEvent, value: number, last: number): number | null {
  const next = { ArrowLeft: value - 1, ArrowRight: value + 1, Home: 0, End: last }[e.key];
  if (next === undefined) return null;
  e.preventDefault();
  e.stopPropagation();
  return Math.min(last, Math.max(0, next));
}

const LEFT = 42;
const RIGHT = 74;
const TOP = 12;
const BOTTOM = 26;
const HEIGHT = 186;

export function LevelsChart({ levels, rows, own, shown, trap, focus, onShow, onOwn, onFocus, onPlay }: {
  levels: number[];
  rows: Row[];
  /** Index of the user's level and of the one being read. */
  own: number;
  shown: number;
  /** The typical mistake on the user's level. Next to the best move it is the line that matters. */
  trap: string | undefined;
  focus: string | null;
  onShow: (level: number | null) => void;
  onOwn: (level: number) => void;
  onFocus: (uci: string | null) => void;
  onPlay: (uci: string) => void;
}) {
  const { t, language } = useI18n();
  const { ref, width } = useWidth();
  const last = levels.length - 1;
  const plot = { w: Math.max(0, width - LEFT - RIGHT), h: HEIGHT - TOP - BOTTOM };
  const { top, ticks } = scale(Math.max(0, ...rows.flatMap((r) => r.percent)));
  const x = (i: number) => LEFT + (last ? (i / last) * plot.w : plot.w / 2);
  const y = (percent: number) => TOP + plot.h * (1 - percent / top);
  const every = plot.w / Math.max(1, last) < 34 ? 2 : 1;
  const ends = rows.map((r) => y(r.percent[last] ?? 0));
  const labels = spread(ends, 19, TOP + plot.h + 2);
  const level = (e: PointerEvent) => Math.min(last, Math.max(0, Math.round(((e.nativeEvent.offsetX - LEFT) / (plot.w || 1)) * last)));
  // The important lines are drawn last, so that they lie on top.
  const order = rows.toSorted((a, b) => rank(a) - rank(b));
  function rank(r: Row) {
    return r.uci === focus ? 4 : r.uci === trap ? 2 : { other: 0, mistake: 1, best: 3 }[r.role];
  }

  return (
    <div ref={ref} className="relative min-w-0" style={{ height: HEIGHT }}>
      {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          role="slider"
          tabIndex={0}
          aria-label={t("levels.own")}
          aria-valuemin={levels[0]}
          aria-valuemax={levels[last]}
          aria-valuenow={levels[own]}
          className="block cursor-pointer touch-none rounded-md outline-none select-none focus-visible:ring-2 focus-visible:ring-ring"
          onPointerMove={(e) => onShow(level(e))}
          onPointerLeave={() => onShow(null)}
          onClick={(e) => onOwn(level(e as unknown as PointerEvent))}
          onKeyDown={(e) => {
            const next = arrow(e, own, last);
            if (next !== null) onOwn(next);
          }}
        >
          <rect x={x(own) - 13} y={TOP - 6} width={26} height={plot.h + 6} rx={5} fill="var(--selected)" />
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={LEFT} x2={x(last)} y1={y(tick)} y2={y(tick)} stroke="var(--border)" />
              <text x={LEFT - 7} y={y(tick)} dy="0.35em" textAnchor="end" fontSize={11} fill="var(--muted-foreground)">
                {(tick / 100).toLocaleString(language, { style: "percent" })}
              </text>
            </g>
          ))}
          {shown !== own && <line x1={x(shown)} x2={x(shown)} y1={TOP - 6} y2={TOP + plot.h} stroke="var(--muted-foreground)" />}
          {levels.map((rating, i) =>
            i === own || (i % every === 0 && Math.abs(i - own) >= every) ? (
              <g key={rating}>
                {i === own && <rect x={x(i) - 18} y={HEIGHT - 20} width={36} height={17} rx={5} fill="var(--primary)" />}
                <text x={x(i)} y={HEIGHT - 11.5} dy="0.35em" textAnchor="middle" fontSize={11} fontWeight={i === own ? 600 : 400} fill={i === own ? "var(--primary-foreground)" : "var(--muted-foreground)"}>
                  {rating}
                </text>
              </g>
            ) : null,
          )}
          {order.map((r) => {
            const strong = r.role === "best" || r.uci === trap || r.uci === focus;
            const i = rows.indexOf(r);
            return (
              <g key={r.uci} opacity={focus && focus !== r.uci ? 0.3 : 1} className="transition-opacity duration-150">
                <path d={`M${x(last) + 5} ${ends[i]}L${x(last) + 13} ${labels[i]}`} stroke={COLOURS[r.role]} opacity={0.6} fill="none" />
                <polyline
                  points={r.percent.map((p, at) => `${x(at)},${y(p)}`).join(" ")}
                  fill="none"
                  stroke={COLOURS[r.role]}
                  strokeWidth={r.role === "best" ? 3 : 2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  opacity={strong ? 1 : 0.55}
                />
                <circle cx={x(shown)} cy={y(r.percent[shown] ?? 0)} r={4} fill={COLOURS[r.role]} stroke="var(--card)" strokeWidth={2} />
              </g>
            );
          })}
        </svg>
      )}
      {width > 0 &&
        rows.map((r, i) => (
          <button
            key={r.uci}
            type="button"
            title={t("levels.play")}
            className={cn(
              "absolute right-0 h-[19px] cursor-pointer truncate rounded-[5px] pr-1 pl-0.5 text-left leading-[19px] outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
              r.role === "other" ? "text-muted-foreground" : "font-semibold text-foreground",
            )}
            style={{ top: (labels[i] ?? 0) - 9.5, width: RIGHT - 14 }}
            onClick={() => onPlay(r.uci)}
            onPointerEnter={() => onFocus(r.uci)}
            onPointerLeave={() => onFocus(null)}
            onFocus={() => onFocus(r.uci)}
            onBlur={() => onFocus(null)}
          >
            <San san={r.san} />
            {r.mark}
          </button>
        ))}
    </div>
  );
}
