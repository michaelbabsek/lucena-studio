import { type KeyboardEvent, type PointerEvent, type ReactNode, useState } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import type { Quality } from "@/lib/quality";

export interface CurveMark {
  index: number;
  /** Blunders are filled, the others are rings, so that colour is not the only difference. */
  quality: Quality;
}

interface Props {
  /** Expected score for White, 0 to 100, starting with the initial position. `null` where nothing is known yet. */
  points: readonly (number | null)[];
  /** Index of the point shown on the board. */
  current?: number;
  onSelect?: (index: number) => void;
  className?: string;
  /** What to call a point in the readout, for example "23…Qxb2". */
  label?: (index: number) => { text: string; node?: ReactNode };
  marks?: readonly CurveMark[];
  /** Points where a new phase of the game begins. */
  dividers?: readonly number[];
}

/** Joined stretches of known points; while a game is being evaluated there can be gaps. */
export function stretches(points: readonly (number | null)[]): { from: number; values: number[] }[] {
  const out: { from: number; values: number[] }[] = [];
  points.forEach((p, i) => {
    const last = out.at(-1);
    if (p === null) return;
    if (last && last.from + last.values.length === i) last.values.push(p);
    else out.push({ from: i, values: [p] });
  });
  return out.filter((s) => s.values.length > 1);
}

/** The course of a whole game: White's share grows from the bottom, like the evaluation bar next to the board. */
export function EvaluationCurve({ points, current, onSelect, className, label, marks = [], dividers = [] }: Props) {
  const { t } = useI18n();
  const [hover, setHover] = useState<number | null>(null);
  const last = Math.max(points.length - 1, 1);
  const x = (i: number) => (i / last) * 100;
  const nearest = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return Math.min(last, Math.max(0, Math.round(((e.clientX - box.left) / box.width) * last)));
  };
  const describe = (i: number) => {
    const value = points[i];
    const share = value === null || value === undefined ? t("report.unknown") : t("report.share", { percent: Math.round(value) });
    return `${label?.(i).text ?? t("report.point", { number: i })}: ${share}`;
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const at = current ?? 0;
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, PageUp: at - 10, PageDown: at + 10, Home: 0, End: last }[e.key];
    if (to === undefined || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    onSelect?.(Math.min(last, Math.max(0, to)));
  };
  const shown = hover;
  const value = shown === null ? null : (points[shown] ?? null);

  return (
    <div
      className={cn("relative h-24 touch-none rounded-md bg-muted outline-none select-none focus-visible:ring-2 focus-visible:ring-ring", onSelect && "cursor-pointer", className)}
      {...(onSelect
        ? { role: "slider", tabIndex: 0, "aria-valuemin": 0, "aria-valuemax": last, "aria-valuenow": current ?? 0, "aria-valuetext": describe(current ?? 0), "aria-label": t("report.curve") }
        : { role: "img", "aria-label": t("report.curve") })}
      onKeyDown={onSelect && onKeyDown}
      onPointerDown={(e) => {
        if (!onSelect || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        onSelect(nearest(e));
      }}
      onPointerMove={(e) => {
        const i = nearest(e);
        setHover(i);
        if (onSelect && e.buttons === 1 && i !== current) onSelect(i);
      }}
      onPointerLeave={() => setHover(null)}
    >
      <div className="absolute inset-0 overflow-hidden rounded-[inherit]">
        <svg viewBox={`0 0 ${last} 100`} preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full">
          {stretches(points).map(({ from, values }) => {
            const line = values.map((v, i) => `${from + i} ${(100 - v).toFixed(2)}`).join("L");
            const end = from + values.length - 1;
            return (
              <g key={from}>
                <path d={`M${from} 0H${end}V100H${from}Z`} fill="var(--loss)" />
                <path d={`M${from} 100L${line}L${end} 100Z`} fill="var(--win)" />
              </g>
            );
          })}
        </svg>
        {dividers.map((i) => (
          <i key={i} className="absolute inset-y-0 w-px bg-muted-foreground/60" style={{ left: `${x(i)}%` }} />
        ))}
        <i className="absolute inset-x-0 top-1/2 h-px bg-muted-foreground/80" />
      </div>
      <div className="pointer-events-none absolute inset-0 rounded-[inherit] border border-border" />
      {marks.map(({ index, quality }) => {
        const v = points[index];
        return v === null || v === undefined ? null : (
          <i
            key={index}
            className="pointer-events-none absolute size-2 -translate-1/2 rounded-full border-2 shadow-[0_0_0_1px_white,0_0_0_2px_#17191c99]"
            style={{ left: `${x(index)}%`, top: `${100 - v}%`, borderColor: `var(--move-${quality})`, background: quality === "blunder" ? `var(--move-${quality})` : "white" }}
          />
        );
      })}
      {shown !== null && shown !== current && <i className="pointer-events-none absolute inset-y-0 w-px -translate-x-1/2 bg-muted-foreground" style={{ left: `${x(shown)}%` }} />}
      {current !== undefined && <i className="pointer-events-none absolute inset-y-0 w-[2px] -translate-x-1/2 bg-[#e9b949] shadow-[0_0_0_1px_#2a0a0e99]" style={{ left: `${x(current)}%` }} />}
      {shown !== null && (
        <div
          className={cn(
            "pointer-events-none absolute z-10 flex items-baseline gap-1.5 whitespace-nowrap rounded-[5px] border border-border bg-card px-1.5 py-0.5 text-card-foreground shadow-sm",
            // The readout keeps clear of the curve.
            (value ?? 0) >= 50 ? "bottom-1" : "top-1",
          )}
          style={{ left: `${x(shown)}%`, transform: `translateX(${-x(shown)}%)` }}
        >
          {/* The value is White's share. */}
          <i className="size-2 self-center rounded-[2px] border border-muted-foreground/60 bg-(--win)" />
          <b className="font-semibold">{value === null ? "–" : `${Math.round(value)} %`}</b>
          <span className="text-muted-foreground">{label?.(shown).node ?? label?.(shown).text ?? t("report.point", { number: shown })}</span>
        </div>
      )}
    </div>
  );
}
