import { cn } from "@/lib/cn";
import type { EngineInfo } from "@/lib/api";
import type { Chance } from "@/lib/engine";
import { describeLine } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { Chip } from "@/ui/chip";
import { Select } from "@/ui/field";
import { San } from "@/ui/san";
import { movesOf } from "./engine-lines";

interface StrengthProps {
  engines: EngineInfo[];
  value: string;
  onChange: (id: string) => void;
}

/** Playing strength of the model: a row of buttons in a wide window, a list in the toolbar of a narrow one. */
export function StrengthRow({ engines, value, onChange }: StrengthProps) {
  const { t } = useI18n();
  return (
    <div role="group" aria-label={t("engine.strength")} className="flex shrink-0 items-center gap-0.5 border-b border-border px-2.5 py-1 @max-sm:hidden">
      <span className="heading mr-2 @max-md:hidden">{t("engine.strength")}</span>
      {engines.map((e) => (
        <button
          key={e.id}
          type="button"
          aria-pressed={e.id === value}
          onClick={() => onChange(e.id)}
          className="h-6 min-w-0 flex-1 cursor-pointer rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-selected aria-pressed:font-semibold aria-pressed:text-foreground"
        >
          {e.rating}
        </button>
      ))}
    </div>
  );
}

export function StrengthSelect({ engines, value, onChange }: StrengthProps) {
  const { t } = useI18n();
  return (
    <Select className="@sm:hidden" aria-label={t("engine.strength")} title={t("engine.strength")} value={value} onChange={(e) => onChange(e.target.value)}>
      {engines.map((e) => (
        <option key={e.id} value={e.id}>
          {e.rating}
        </option>
      ))}
    </Select>
  );
}

const row = "grid h-7 shrink-0 grid-cols-[minmax(100px,1fr)_56px_minmax(0,2.4fr)] items-center whitespace-nowrap gap-3 border-b border-border px-2.5";

/** What people of this strength play here, compared with Stockfish's choice when a window of the same board knows it. */
export function HumanMoves({ fen, chances, count, rows, best }: { fen: string; chances: Chance[]; count: number; rows: number; best: string | null }) {
  const { t } = useI18n();
  const label = describeLine(fen, [chances[0]?.uci ?? ""])[0]?.label ?? "";
  const top = chances.slice(0, count);
  const missing = chances.slice(count).find((c) => c.san === best);
  const shown = missing ? [...top, missing] : top;
  const rest = chances.reduce((sum, c) => sum + c.percent, 0) - shown.reduce((sum, c) => sum + c.percent, 0);
  const scale = 100 / Math.max(1, chances[0]?.percent ?? 1);
  return (
    <ul aria-label={t("engine.frequency")} className="flex flex-col">
      <li className={cn(row, "heading h-6")} aria-hidden="true">
        <span>{t("engine.move")}</span>
        <span className="text-right">{t("engine.share")}</span>
      </li>
      {!chances.length &&
        Array.from({ length: rows }, (_, i) => (
          <li key={i} className={row} aria-hidden="true">
            <span className="h-2 w-10 rounded-full bg-muted" />
          </li>
        ))}
      {shown.map((c, i) => (
        <li key={i} data-row className={cn(row, "relative hover:bg-muted/60")}>
          <span className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              {...movesOf([c.uci])}
              className="cursor-pointer rounded-sm font-semibold outline-none before:absolute before:inset-0 focus-visible:before:ring-2 focus-visible:before:ring-ring focus-visible:before:ring-inset"
            >
              {label}
              <San san={c.san} />
            </button>
            {c.san === best && (
              <span title={t("engine.bestMove")} className="flex">
                <Chip kind="stockfish" />
                <span className="sr-only">{t("engine.bestMove")}</span>
              </span>
            )}
          </span>
          <Share percent={c.percent} />
          <Bar width={c.percent * scale} />
        </li>
      ))}
      {rest >= 0.5 && (
        <li className={cn(row, "text-muted-foreground")}>
          <span>{t("engine.other")}</span>
          <Share percent={rest} />
          {/* Many rare moves together would outgrow the scale. */}
          {rest * scale <= 100 && <Bar width={rest * scale} faded />}
        </li>
      )}
    </ul>
  );
}

function Share({ percent }: { percent: number }) {
  const { num } = useI18n();
  return <span className="text-right">{percent < 0.5 ? "<1" : num(Math.round(percent))}{"\u00a0%"}</span>;
}

function Bar({ width, faded }: { width: number; faded?: boolean }) {
  return (
    <span aria-hidden="true">
      <span
        className={cn("block h-2 rounded-xs transition-[width] duration-200", faded && "opacity-45")}
        style={{ width: `${Math.min(100, Math.max(width, 0.8))}%`, background: "var(--data-maia)" }}
      />
    </span>
  );
}

/** Tells where people and Stockfish part. Keeps its place while Stockfish is still thinking. */
export function Comparison({ chances, best }: { chances: Chance[]; best: string | null }) {
  const { t } = useI18n();
  const top = chances[0];
  const share = chances.find((c) => c.san === best)?.percent ?? 0;
  return (
    <p className="flex min-h-8 shrink-0 items-center gap-2 border-t border-border px-2.5 py-1">
      <Chip kind="stockfish" className="shrink-0" />
      {!top || !best ? (
        <span className="text-muted-foreground">{t("engine.comparing")}</span>
      ) : top.san === best ? (
        <span className="text-muted-foreground">{t("engine.sameChoice")}</span>
      ) : (
        <span>
          <strong className="font-semibold">
            {t("engine.prefers")} <San san={best} />
          </strong>
          {" · "}
          {share < 0.5 ? t("engine.hardlyFound") : t("engine.found", { percent: Math.round(share) })}
        </span>
      )}
    </p>
  );
}
