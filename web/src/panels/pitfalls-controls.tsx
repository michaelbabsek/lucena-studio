// The settings of the pitfalls window, shared by the search from a position and the one through a repertoire.
import type { ReactNode } from "react";
import type { EngineInfo } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useEngines } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { boards } from "@/lib/state";
import { DEFAULT_ELO, type Model, atStrength, humanModels, modelOf } from "@/lib/strength";
import { Button } from "@/ui/button";
import { Select } from "@/ui/field";
import { PACES, type Settings } from "./pitfalls-logic";
import { pawns } from "./pitfalls-parts";
import { BoardSelect, Toolbar } from "./shared";
import { Network, Strength } from "./strength";
import type { PanelParams, PanelProps } from "./types";

const MAX_COST = 200;
const DEFAULT_COST = 50;
const COUNTS = [3, 5, 10, 20];
const DEFAULT_COUNT = 10;
const SCOPES = ["position", "book"] as const;
export type Scope = (typeof SCOPES)[number];

export const scopeOf = (params: PanelParams): Scope => (params.options?.scope === "book" ? "book" : "position");

export interface Chosen {
  settings: Settings;
  /** Missing while the engines load and if there is no network that imitates people. */
  model: Model | undefined;
  engines: EngineInfo[];
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/** What is set in the bar, with defaults for the rest. */
export function useSettings(params: PanelParams): Chosen {
  const known = useEngines();
  const engines = known.data ?? [];
  const options = params.options ?? {};
  const models = humanModels(engines);
  const model = modelOf(models, options.engine as string | undefined) ?? models[0];
  const choice = model && atStrength(model, Number(options.elo ?? DEFAULT_ELO));
  const settings: Settings = {
    engine: choice?.engine ?? "",
    elo: choice?.elo ?? null,
    pace: options.pace === "blitz" ? "blitz" : "classical",
    delta: Number(options.delta ?? DEFAULT_COST),
    lines: Number(options.lines ?? DEFAULT_COUNT),
  };
  return { settings, model, engines, loading: !known.data && !known.error, error: known.error?.message ?? null, reload: known.reload };
}

/** Scope, network, strength, cost and number of lines. `children` is the button that starts the search. */
export function PitfallsControls({ params, update, children }: PanelProps & { children: ReactNode }) {
  const { t } = useI18n();
  const { settings, model, engines } = useSettings(params);
  const set = (change: Record<string, string | number>) => update({ options: { ...params.options, ...change } });
  const scope = scopeOf(params);
  const choice = model && atStrength(model, Number(params.options?.elo ?? DEFAULT_ELO));
  return (
    <>
      <Toolbar>
        <div role="group" aria-label={t("pitfalls.scope")} className="flex">
          {SCOPES.map((s, i) => (
            <Button key={s} aria-pressed={scope === s} className={i ? "-ml-px rounded-l-none" : "rounded-r-none"} title={t(`pitfalls.scopeHint.${s}`)} onClick={() => set({ scope: s })}>
              {t(`pitfalls.scope.${s}`)}
            </Button>
          ))}
        </div>
        {children}
        <Network engines={engines} engine={settings.engine} elo={choice?.elo} onChange={set} />
        <Select aria-label={t("pitfalls.count")} title={t("pitfalls.countHint")} value={settings.lines} onChange={(e) => set({ lines: Number(e.target.value) })}>
          {COUNTS.map((count) => (
            <option key={count} value={count}>
              {t("pitfalls.top", { count })}
            </option>
          ))}
        </Select>
        <BoardSelect
          value={params.board ?? 1}
          onChange={(next) => {
            boards.create(next);
            update({ board: next });
          }}
        />
      </Toolbar>
      {model && (
        <Sliders className="border-b border-border px-2.5 py-0.5" engines={engines} settings={settings} elo={choice?.elo} hint={t(scope === "book" ? "pitfalls.costHintBook" : "pitfalls.costHint")} onChange={set} />
      )}
    </>
  );
}

interface SlidersProps {
  engines: EngineInfo[];
  settings: Settings;
  elo: number | undefined;
  /** What the cost is compared with. */
  hint: string;
  className?: string;
  onChange: (change: Record<string, string | number>) => void;
}

/** The strength of the opponent and what a move may cost. */
export function Sliders({ engines, settings, elo, hint, className, onChange }: SlidersProps) {
  const { t, language } = useI18n();
  const cost = t("pitfalls.pawns", { count: pawns(settings.delta, language) });
  return (
    <div className={cn("grid shrink-0 grid-cols-1 gap-x-5 @md:grid-cols-2", className)}>
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="w-20 shrink-0 whitespace-nowrap text-muted-foreground @md:w-auto">{t("pitfalls.strength")}</span>
        <Strength className="min-w-0 flex-1" engines={engines} engine={settings.engine} elo={elo} hint={t(`pitfalls.eloHint.${settings.pace}`)} onChange={onChange} />
        <Select aria-label={t("pitfalls.pace")} title={t(`pitfalls.paceHint.${settings.pace}`)} value={settings.pace} onChange={(e) => onChange({ pace: e.target.value })}>
          {PACES.map((pace) => (
            <option key={pace} value={pace}>
              {t(`pitfalls.pace.${pace}`)}
            </option>
          ))}
        </Select>
      </div>
      <label className="flex min-w-0 items-center gap-2.5" title={hint}>
        <span className="w-20 shrink-0 whitespace-nowrap text-muted-foreground @md:w-auto">{t("pitfalls.maxCost")}</span>
        <input
          type="range"
          className="h-6 min-w-0 flex-1 cursor-pointer rounded-md accent-primary outline-none focus-visible:ring-2 focus-visible:ring-ring"
          min={0}
          max={MAX_COST}
          step={10}
          value={settings.delta}
          aria-valuetext={cost}
          // Arrow keys move the slider and not the game on the board.
          onKeyDown={(e) => e.key.startsWith("Arrow") && e.stopPropagation()}
          onChange={(e) => onChange({ delta: Number(e.target.value) })}
        />
        <output className="shrink-0 text-right font-semibold tabular-nums">{cost}</output>
      </label>
    </div>
  );
}
