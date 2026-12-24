import type { KeyboardEvent } from "react";
import type { EngineInfo } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { DEFAULT_ELO, type Model, atStrength, humanModels, modelOf } from "@/lib/strength";
import { Select } from "@/ui/field";

/** The networks to choose from. The engine list starts with the largest one. */
export function ModelSelect({ models, value, onChange }: { models: Model[]; value: string; onChange: (model: Model) => void }) {
  const { t } = useI18n();
  const free = models.filter((m) => !m.fixed);
  const note = (m: Model) => (free.length < 2 ? "" : m === free[0] ? ` · ${t("engine.mostAccurate")}` : m === free.at(-1) ? ` · ${t("engine.fastest")}` : "");
  if (models.length < 2) return null;
  return (
    <Select className="min-w-0 truncate" aria-label={t("engine.network")} title={t("engine.networkHint")} value={value} onChange={(e) => onChange(models.find((m) => m.id === e.target.value) as Model)}>
      {models.map((m) => (
        <option key={m.id} value={m.id}>
          {m.fixed ? `${m.name} · ${m.min}–${m.max}` : `${m.name}${note(m)}`}
        </option>
      ))}
    </Select>
  );
}

interface StrengthProps {
  engines: EngineInfo[];
  engine: string | undefined;
  elo: number | undefined;
  onChange: (choice: { engine: string; elo: number }) => void;
  className?: string;
}

function chosen({ engines, engine, elo }: StrengthProps) {
  const models = humanModels(engines);
  const model = modelOf(models, engine) ?? models[0];
  return model && { models, model, value: atStrength(model, engines.find((e) => e.id === engine)?.rating ?? elo ?? DEFAULT_ELO).elo };
}

/** Another network keeps the playing strength, as far as it goes. */
export function Network(props: StrengthProps) {
  const now = chosen(props);
  return now ? <ModelSelect models={now.models} value={now.model.id} onChange={(m) => props.onChange(atStrength(m, now.value))} /> : null;
}

/** Playing strength of Maia, the same everywhere. */
export function Strength({ className, ...props }: StrengthProps) {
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
        title={t("engine.strengthHint")}
        min={model.min}
        max={model.max}
        step={model.step}
        value={value}
        onKeyDown={keep}
        onChange={(e) => props.onChange(atStrength(model, Number(e.target.value)))}
      />
      <output className="w-9 shrink-0 text-right text-[15px] font-semibold" title={t("engine.strengthHint")}>
        {value}
      </output>
    </div>
  );
}
