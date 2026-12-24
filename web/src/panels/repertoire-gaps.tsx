import { ChevronDown, X } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/ui/button";
import { Select } from "@/ui/field";
import { type Gap, REASONS, type Reason, type Report, type Variant, percentText } from "./repertoire-data";
import { Line } from "./repertoire-parts";

const SHOWN = 6;

/** How much of the opening phase is covered, in total and per main variation. */
export function Coverage({ report, depth, name, variant, onVariant }: { report: Report; depth: number; name?: string; variant: string; onVariant: (variant: string) => void }) {
  const { t, num } = useI18n();
  const [all, setAll] = useState(false);
  /** Only in narrow windows, where the gaps matter more. */
  const [unfolded, setUnfolded] = useState(false);
  const percent = (n: number) => Math.round(n * 100);
  return (
    <section className="border-b border-border px-3 pt-2 pb-1.5 @3xl:pt-3 @3xl:pb-2">
      <h3 className="heading">{t("repertoire.coverage")}</h3>
      <div className="mt-1 flex items-center gap-3" title={t("repertoire.coverageHint")}>
        <strong className="shrink-0 whitespace-nowrap font-display text-[34px] leading-10 font-bold tracking-tight">
          {num(percent(report.coverage))}
          <span className="text-xl"> %</span>
        </strong>
        <p className="min-w-0 text-pretty text-muted-foreground">
          {name ? t("repertoire.coverageText.other", { name, moves: depth }) : t("repertoire.coverageText.you", { moves: depth })}
        </p>
      </div>
      <p className="mt-1 text-muted-foreground">
        {report.games < 10 ? t("repertoire.few", { count: report.games }) : t("repertoire.record", { games: report.games, score: percent(report.score ?? 0) })}
      </p>
      <h3 className="heading mt-3 mb-1 hidden @3xl:block">{t("repertoire.variants")}</h3>
      <Button variant="ghost" size="small" aria-expanded={unfolded} className="-ml-2 @3xl:hidden" onClick={() => setUnfolded(!unfolded)}>
        {t("repertoire.variants")}
        <ChevronDown aria-hidden="true" className={cn("transition-transform duration-150", unfolded && "rotate-180")} />
      </Button>
      <ul className={cn("-mx-1.5 @3xl:block", !unfolded && "hidden")}>
        {report.variants.slice(0, all ? undefined : SHOWN).map((v) => {
          const id = variantId(v);
          return (
            <li key={id}>
              <button
                type="button"
                aria-pressed={id === variant}
                title={t("repertoire.variantTitle", { coverage: percent(v.coverage), reach: percentText(v.reach, num) })}
                onClick={() => onVariant(id === variant ? "" : id)}
                className="grid h-7 w-full cursor-pointer grid-cols-[72px_minmax(0,1fr)_72px_38px] items-center gap-2 rounded-md px-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-selected"
              >
                <span className="font-medium">
                  <Line moves={v.line} />
                </span>
                <span className="truncate text-muted-foreground">{v.opening?.name}</span>
                <Meter value={v.coverage} />
                <span className="text-right">{num(percent(v.coverage))} %</span>
              </button>
            </li>
          );
        })}
      </ul>
      {report.variants.length > SHOWN && (
        <Button variant="ghost" size="small" className={cn("-ml-2 @3xl:inline-flex", !unfolded && "hidden")} onClick={() => setAll(!all)}>
          {all ? t("repertoire.fewerVariants") : t("repertoire.allVariants", { count: report.variants.length })}
        </Button>
      )}
    </section>
  );
}

export const variantId = (v: Pick<Variant, "line">) => v.line.map((m) => m.uci).join(" ");

function Meter({ value }: { value: number }) {
  return (
    <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-border">
      <span className="block h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${value * 100}%` }} />
    </span>
  );
}

export function GapFilter({ gaps, value, onChange, variant, onClear }: { gaps: Gap[]; value: Reason | ""; onChange: (value: Reason | "") => void; variant?: Variant; onClear: () => void }) {
  const { t } = useI18n();
  const count = (reason: Reason) => gaps.filter((g) => g.reason === reason).length;
  return (
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-border bg-card px-3 py-1.5">
      <h3 className="heading mr-auto">{t("repertoire.byImportance")}</h3>
      {variant && (
        <Button size="small" onClick={onClear} title={t("repertoire.clearVariant")}>
          <Line moves={variant.line} />
          <X aria-hidden="true" />
        </Button>
      )}
      <Select className="h-6 max-w-[190px]" aria-label={t("repertoire.filter")} value={value} onChange={(e) => onChange(e.target.value as Reason | "")}>
        <option value="">{t("repertoire.all", { count: gaps.length })}</option>
        {REASONS.filter((r) => count(r) > 0 || r === value).map((r) => (
          <option key={r} value={r}>
            {t(`repertoire.kind.${r}`, { count: count(r) })}
          </option>
        ))}
      </Select>
    </div>
  );
}

export function GapList({ gaps, max, selected, onSelect, onOpen }: { gaps: Gap[]; max: number; selected?: Gap; onSelect: (gap: Gap) => void; onOpen: (gap: Gap) => void }) {
  const { t, num } = useI18n();
  const move = (e: KeyboardEvent<HTMLUListElement>) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const buttons = [...e.currentTarget.querySelectorAll("button")];
    const index = buttons.indexOf(e.target as HTMLButtonElement) + step;
    const gap = gaps[index];
    if (!gap) return;
    buttons[index]?.focus();
    onSelect(gap);
  };
  return (
    <ul onKeyDown={move}>
      {gaps.map((gap) => {
        const one = num(Math.max(1, Math.round(1 / gap.reach)));
        return (
          <li key={gap.fen} className="border-b border-border">
            <button
              type="button"
              aria-current={gap === selected}
              onClick={() => onOpen(gap)}
              className="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] gap-x-3 px-3 py-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=true]:@3xl:bg-selected"
            >
              <span className="truncate">
                <Line moves={gap.line} tail={6} strong />
              </span>
              <span className="text-right" title={t("repertoire.frequencyTitle", { count: one })}>
                {t("repertoire.frequency", { count: one })}
              </span>
              <span className="truncate text-muted-foreground">
                <Short gap={gap} />
              </span>
              <span aria-hidden="true" className="flex w-14 items-center justify-end">
                <span className="h-1 rounded-full bg-primary" style={{ width: `${Math.max(5, (gap.importance / max) * 100)}%` }} />
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Short({ gap }: { gap: Gap }) {
  const { t, num } = useI18n();
  const percent = (n: number | null) => Math.round((n ?? 0) * 100);
  switch (gap.reason) {
    case "missing":
      return t(`repertoire.short.missing${Math.min(gap.games, 2) as 0 | 1 | 2}`, { share: percentText(gap.share, num) });
    case "undecided":
      return t("repertoire.short.undecided", { count: gap.moves.length, games: gap.games });
    case "weak":
      return t("repertoire.short.weak", { score: percent(gap.score), games: gap.games, expected: percent(gap.expected) });
    case "strayed":
      return t("repertoire.short.strayed", { games: gap.strayed[0], strayed: gap.strayed[1] });
    case "offbeat":
      return t("repertoire.short.offbeat");
  }
}

export const inVariant = (gap: Gap, variant: string) => !variant || `${gap.line.map((m) => m.uci).join(" ")} `.startsWith(`${variant} `);
