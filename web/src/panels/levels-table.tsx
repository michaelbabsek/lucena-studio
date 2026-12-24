import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { San } from "@/ui/san";
import type { Row } from "./levels-chart";

/** The same numbers as in the chart, for reading exactly: moves by level, darker means more popular. */
export function LevelsTable({ levels, rows, top, own, onOwn, onPlay }: {
  levels: number[];
  rows: Row[];
  /** Share that gets the strongest tint. */
  top: number;
  own: number;
  onOwn: (level: number) => void;
  onPlay: (uci: string) => void;
}) {
  const { t } = useI18n();
  return (
    <table className="w-full table-fixed border-separate border-spacing-x-[2px] border-spacing-y-[2px]">
      <thead>
        <tr>
          <th scope="col" className="w-[62px] text-left font-normal text-muted-foreground @md:w-20">
            {t("levels.move")}
          </th>
          {levels.map((rating, i) => (
            <th key={rating} scope="col" className="p-0 font-normal">
              <button
                type="button"
                aria-pressed={i === own}
                title={t("levels.choose", { level: String(rating) })}
                onClick={() => onOwn(i)}
                className={cn(
                  "h-5 w-full cursor-pointer rounded-[5px] text-[9px] leading-5 tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring @md:text-[11px]",
                  i === own ? "bg-primary font-semibold text-primary-foreground" : "text-muted-foreground hover:bg-muted",
                )}
              >
                {rating}
              </button>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.uci}>
            <th scope="row" className="p-0 text-left font-normal">
              <button
                type="button"
                title={t("levels.play")}
                onClick={() => onPlay(r.uci)}
                className={cn("h-6 w-full cursor-pointer truncate rounded-[5px] text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring", r.role !== "other" && "font-semibold")}
              >
                <San san={r.san} />
                {r.mark}
              </button>
            </th>
            {r.percent.map((p, i) => (
              <td
                key={levels[i]}
                className={cn("h-6 rounded-[4px] p-0 text-center text-[11px] @md:text-[13px]", i === own && "font-semibold")}
                style={{ background: `color-mix(in srgb, var(--data-maia) ${Math.round((p / top) * 50)}%, var(--muted))` }}
              >
                {p < 0.5 ? <span className="text-muted-foreground">·</span> : Math.round(p)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
