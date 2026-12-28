import { useEffect, useRef, useState } from "react";
import type { Filter } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { Input, Select } from "@/ui/field";
import { type View, changed, fieldName, isSided, rangeChange, rangeOf } from "./filter-logic";

interface Props {
  field: "elo" | "date" | "moves";
  filter: Filter;
  view: View;
  /** Without a filter nothing changes. `left` says that the user went on elsewhere. */
  onDone: (filter: Filter | null, left: boolean) => void;
}

/** Two limits in the line itself. Enter or leaving applies them, Escape does not. */
export function RangeEditor({ field, filter, view, onDone }: Props) {
  const { t } = useI18n();
  const [limits, setLimits] = useState(() => rangeOf(field, filter));
  const [whose, setWhose] = useState(filter.eloOf ?? (view ? "opponent" : ""));
  const [wrong, setWrong] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    first.current?.focus();
    first.current?.select();
  }, [field]);

  const apply = (left: boolean) => {
    const change = rangeChange(field, ...limits);
    if (!change) return left ? onDone(null, true) : setWrong(true);
    const some = Object.values(change).some((v) => v !== undefined);
    const next = changed(filter, field === "elo" ? { ...change, eloOf: some ? ((whose || undefined) as Filter["eloOf"]) : undefined } : change, view);
    onDone(JSON.stringify(next) === JSON.stringify(changed(filter, {}, view)) ? null : next, left);
  };
  const name = fieldName(field, t);
  const year = new Date().getFullYear();
  const hints = field === "date" ? [String(year - 1), `${year}-06`] : ["≥", "≤"];
  return (
    <span
      role="group"
      aria-label={name}
      className="flex h-7 items-center gap-1"
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && apply(true)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onDone(null, false);
        } else if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
          e.preventDefault();
          apply(false);
        }
      }}
    >
      {field === "elo" ? (
        <Select className="h-6 min-w-0 shrink pr-0 pl-1" aria-label={t("filter.whose")} value={whose} onChange={(e) => setWhose(e.target.value as typeof whose)}>
          {!view && <option value="">{t("filter.elo.both")}</option>}
          {!view && <option value="any">{t("filter.elo.any")}</option>}
          {isSided(filter, view) && <option value="opponent">{t("filter.elo.opponent")}</option>}
          {isSided(filter, view) && <option value="own">{t("filter.elo.own")}</option>}
        </Select>
      ) : (
        <span className="text-muted-foreground">{name}</span>
      )}
      {limits.map((value, i) => (
        <Input
          key={i}
          ref={i ? undefined : first}
          className={cn("h-6 px-1.5", field === "date" ? "w-23" : "w-13", wrong && "border-destructive")}
          aria-label={t(i ? "filter.to" : "filter.from", { label: name })}
          aria-invalid={wrong || undefined}
          inputMode={field === "date" ? undefined : "numeric"}
          maxLength={field === "date" ? 10 : 4}
          autoComplete="off"
          placeholder={hints[i]}
          value={value}
          onChange={(e) => {
            setWrong(false);
            setLimits(i ? [limits[0], e.target.value] : [e.target.value, limits[1]]);
          }}
        />
      ))}
    </span>
  );
}
