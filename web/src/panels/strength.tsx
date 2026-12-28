import type { KeyboardEvent } from "react";
import type { EngineInfo } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { DEFAULT_ELO, type Model, atStrength, humanModels, modelOf } from "@/lib/strength";
import { Select } from "@/ui/field";

function ModelOptions({ models }: { models: Model[] }) {
  const { t } = useI18n();
  const note = (m: Model) => (models.length < 2 ? "" : m === models[0] ? ` · ${t("engine.mostAccurate")}` : m === models.at(-1) ? ` · ${t("engine.fastest")}` : "");
  return models.map((m) => (
    <option key={m.id} value={m.id}>
      {`${m.name}${note(m)}`}
    </option>
  ));
}

/** The networks to choose from. The engine list starts with the largest one. */
export function ModelSelect({ models, value, onChange }: { models: Model[]; value: string; onChange: (model: Model) => void }) {
  const { t } = useI18n();
  if (models.length < 2) return null;
  return (
    <Select className="min-w-0 truncate" aria-label={t("engine.network")} title={t("engine.networkHint")} value={value} onChange={(e) => onChange(models.find((m) => m.id === e.target.value) as Model)}>
      <ModelOptions models={models} />
    </Select>
  );
}

interface StrengthProps {
  engines: EngineInfo[];
  engine: string | undefined;
  elo: number | undefined;
  onChange: (choice: { engine: string; elo: number }) => void;
  className?: string;
  /** What the number means, if it is not a rating on Lichess. */
  hint?: string;
}

function chosen({ engines, engine, elo }: StrengthProps) {
  const models = humanModels(engines);
  const model = modelOf(models, engine) ?? models[0];
  return model && { models, model, value: atStrength(model, elo ?? DEFAULT_ELO).elo };
}

/** Another network keeps the playing strength, as far as it goes. */
export function Network(props: StrengthProps) {
  const now = chosen(props);
  return now ? <ModelSelect models={now.models} value={now.model.id} onChange={(m) => props.onChange(atStrength(m, now.value))} /> : null;
}

/** Every engine there is, the same wherever one is chosen. Maia keeps the playing strength, as far as the network goes. */
export function EngineSelect({ engines, engine, elo, onChange, label, className }: Omit<StrengthProps, "onChange" | "hint"> & { /** What it is chosen for, if not for a window. */ label?: string; onChange: (choice: { engine: string; elo?: number }) => void }) {
  const { t } = useI18n();
  const models = humanModels(engines);
  const search = engines.filter((e) => e.kind === "search");
  const choose = (id: string) => {
    const model = models.find((m) => m.id === id);
    onChange(model ? atStrength(model, elo ?? DEFAULT_ELO) : { engine: id });
  };
  return (
    <Select className={cn("min-w-0 max-w-56 flex-1 basis-28 truncate", className)} aria-label={label ?? t("engine.engine")} title={label ? undefined : t("engine.engineHint")} value={modelOf(models, engine)?.id ?? engine} onChange={(e) => choose(e.target.value)}>
      {search.length > 0 && (
        <optgroup label={t("engine.calculating")}>
          {search.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </optgroup>
      )}
      {models.length > 0 && (
        <optgroup label={t("engine.predicting")}>
          <ModelOptions models={models} />
        </optgroup>
      )}
    </Select>
  );
}

/** Playing strength of Maia, the same everywhere. */
export function Strength({ className, hint, ...props }: StrengthProps) {
  const { t } = useI18n();
  const now = chosen(props);
  if (!now) return null;
  const { model, value } = now;
  // Arrow keys move the slider and not the game on the board.
  const keep = (e: KeyboardEvent) => e.key.startsWith("Arrow") && e.stopPropagation();
  return (
    <div role="group" aria-label={t("engine.strength")} className={cn("flex items-center gap-2.5", className)}>
      <input
        type="range"
        className="h-6 min-w-0 flex-1 cursor-pointer rounded-md accent-primary outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={t("engine.strength")}
        title={hint ?? t("engine.strengthHint")}
        min={model.min}
        max={model.max}
        step={model.step}
        value={value}
        onKeyDown={keep}
        onChange={(e) => props.onChange(atStrength(model, Number(e.target.value)))}
      />
      <output className="w-9 shrink-0 text-right text-[15px] font-semibold" title={hint ?? t("engine.strengthHint")}>
        {value}
      </output>
    </div>
  );
}
