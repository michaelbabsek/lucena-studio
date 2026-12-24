import { type PointerEvent, useState } from "react";
import type { MoveNode } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { San } from "@/ui/san";
import { arrow, useWidth } from "./levels-chart";
import { type Humanity, portrait } from "./levels-data";

const HALF = 30;
const RARE = 5;

/** Number and side to move from the position before a move. */
function numbered(fenBefore: string) {
  const [, turn, , , , number] = fenBefore.split(" ");
  return { white: turn !== "b", label: `${number}${turn === "b" ? "…" : "."}` };
}

/** How likely every move of the game was on one level: White upwards, Black downwards. Low bars are surprises. */
export function HumanCurve({ start, nodes, data, level, ply, onPly }: {
  start: string;
  nodes: MoveNode[];
  data: Humanity;
  level: number;
  /** Number of moves played so far on the board. */
  ply: number;
  onPly: (ply: number) => void;
}) {
  const { t, language } = useI18n();
  const { ref, width } = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const percent = (p: number) => (p < 1 ? `< ${(0.01).toLocaleString(language, { style: "percent" })}` : (p / 100).toLocaleString(language, { style: "percent" }));
  const first = numbered(start).white ? 0 : 1;
  const step = width / Math.max(nodes.length, 24);
  const bar = Math.min(10, Math.max(1, step - (step > 4 ? 2 : 0.5)));
  const at = (e: PointerEvent) => Math.min(nodes.length - 1, Math.max(0, Math.floor(e.nativeEvent.offsetX / step)));
  const shown = hover ?? (ply > 0 ? ply - 1 : null);
  const node = shown === null ? undefined : nodes[shown];
  const chance = shown === null ? 0 : (data.plies[shown]?.[level] ?? 0);
  const rating = String(data.levels[level]);
  const last = data.levels.length - 1;
  const similar = (i: number) => t(i === last ? "levels.similarTop" : i === 0 ? "levels.similarBottom" : "levels.similar", { level: String(data.levels[i]) });
  const sides = [
    { name: t("common.white"), look: portrait(data, first, level) },
    { name: t("common.black"), look: portrait(data, 1 - first, level) },
  ];

  return (
    <section className="grid gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="heading">{t("levels.human")}</h3>
        <p className="text-muted-foreground">
          {node && shown !== null ? (
            <>
              <span className="font-semibold text-foreground">
                {numbered(nodes[shown - 1]?.fen ?? start).label}
                <San san={node.san} />
              </span>{" "}
              {t(chance < RARE ? "levels.chanceRare" : "levels.chance", { percent: percent(chance), level: rating })}
            </>
          ) : (
            t("levels.humanHint")
          )}
        </p>
      </div>
      <div ref={ref}>
        {width > 0 && (
          <svg
            width={width}
            height={2 * HALF + 2}
            role="slider"
            tabIndex={0}
            aria-label={t("levels.human")}
            aria-valuemin={0}
            aria-valuemax={nodes.length}
            aria-valuenow={ply}
            aria-valuetext={node ? `${node.san} ${percent(chance)}` : undefined}
            className="block cursor-pointer touch-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onPointerMove={(e) => setHover(at(e))}
            onPointerLeave={() => setHover(null)}
            onClick={(e) => onPly(at(e as unknown as PointerEvent) + 1)}
            onKeyDown={(e) => {
              const next = arrow(e, ply, nodes.length);
              if (next !== null) onPly(next);
            }}
          >
            {shown !== null && <rect x={shown * step} width={Math.max(step, 2)} height={2 * HALF + 2} fill="var(--selected)" />}
            {data.plies.map((p, i) => {
              const value = p[level] ?? 0;
              const h = Math.max(1.5, (value / 100) * (HALF - 1));
              const up = i % 2 === first;
              return (
                <rect
                  key={i}
                  x={i * step + (step - bar) / 2}
                  y={up ? HALF - h : HALF + 2}
                  width={bar}
                  height={h}
                  rx={Math.min(1.5, bar / 3)}
                  fill="var(--data-maia)"
                  opacity={i === shown ? 1 : 0.75}
                />
              );
            })}
            <line x1={0} x2={width} y1={HALF + 1} y2={HALF + 1} stroke="var(--border)" />
          </svg>
        )}
      </div>
      {sides.some((s) => s.look) && (
        <dl className="grid gap-x-4 gap-y-0.5 @sm:grid-cols-2" title={t("levels.similarHint")}>
          {sides.map(
            ({ name, look }) =>
              look && (
                <div key={name} className="flex gap-1.5">
                  <dt className="font-semibold">{name}</dt>
                  <dd className="text-muted-foreground">{similar(look.similar)}, {t("levels.average", { percent: percent(look.average) })}</dd>
                </div>
              ),
          )}
        </dl>
      )}
    </section>
  );
}
