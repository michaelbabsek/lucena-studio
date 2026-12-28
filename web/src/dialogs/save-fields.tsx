import { Plus, X } from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { TAGS, tagName } from "@/panels/filter-names";
import { Button } from "@/ui/button";
import { Field, Input, Select } from "@/ui/field";
import { type FieldName, type GameDetails, MAX_OTHERS, type Other, nameProblem, pgnDate } from "./save-headers";

/** Headers that PGN files have for each player. */
const OF_PLAYER = new Set<string>(["Title", "Team", "FideId"]);
const KNOWN = TAGS.filter((tag) => tag !== "Round" && tag !== "Site" && tag !== "TimeControl").flatMap((tag) => (OF_PLAYER.has(tag) ? [`White${tag}`, `Black${tag}`] : [tag]));

/** Everything the headers of a game say, to be changed. */
export function GameFields({ details, onChange }: { details: GameDetails; onChange: (details: GameDetails) => void }) {
  const { t } = useI18n();
  const known = useId();
  const rows = useRef<HTMLDivElement>(null);
  const { others } = details;
  const field = (name: FieldName, props: { inputMode?: "numeric"; placeholder?: string; autoFocus?: boolean; maxLength?: number } = {}) => (
    <Input value={details[name]} maxLength={200} autoComplete="off" onChange={(e) => onChange({ ...details, [name]: name.endsWith("Elo") ? e.target.value.replace(/\D/g, "").slice(0, 4) : e.target.value })} {...props} />
  );
  const setOther = (index: number, change: Partial<Other>) => onChange({ ...details, others: others.map((o, i) => (i === index ? { ...o, ...change } : o)) });
  const added = useRef(false);
  const add = () => {
    added.current = true;
    onChange({ ...details, others: [...others, { name: "", value: "" }] });
  };
  useLayoutEffect(() => {
    if (added.current) rows.current?.querySelector<HTMLInputElement>("[data-row]:last-of-type input")?.focus();
    added.current = false;
  }, [others.length]);
  /** "WhiteTitle" is explained as "White: Title". */
  const meaning = (name: string) => {
    const [, side, tag] = /^(White|Black)([A-Z]\w*)$/.exec(name) ?? [];
    return side && tag ? `${t(side === "White" ? "common.white" : "common.black")}: ${tagName(tag, t)}` : tagName(name, t);
  };
  return (
    <>
      {(["White", "Black"] as const).map((color) => (
        <div key={color} className="grid grid-cols-[1fr_5rem] gap-2">
          <Field label={t(color === "White" ? "common.white" : "common.black")}>{field(color, { placeholder: t("board.saving.name"), autoFocus: color === "White" })}</Field>
          <Field label="Elo">{field(`${color}Elo`, { inputMode: "numeric" })}</Field>
        </div>
      ))}
      <div className="grid grid-cols-2 gap-2">
        <Field label={t("board.saving.result")}>
          <Select className="h-8" value={details.Result} onChange={(e) => onChange({ ...details, Result: e.target.value })}>
            <option value="*">{t("board.saving.open")}</option>
            <option value="1-0">1–0</option>
            <option value="1/2-1/2">½–½</option>
            <option value="0-1">0–1</option>
          </Select>
        </Field>
        <Field label={t("board.saving.date")}>
          {field("Date", { placeholder: t("board.saving.dateExample") })}
          {pgnDate(details.Date) === null && (
            <span role="alert" className="text-destructive">
              {t("board.saving.dateWrong")}
            </span>
          )}
        </Field>
      </div>
      <div className="grid grid-cols-[1fr_5rem] gap-2">
        <Field label={t("board.saving.event")}>{field("Event")}</Field>
        <Field label={t("board.saving.round")}>{field("Round")}</Field>
      </div>
      <Field label={t("board.saving.site")}>{field("Site")}</Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t("board.saving.eco")}>{field("ECO", { placeholder: "B90", maxLength: 8 })}</Field>
        <Field label={t("board.saving.timeControl")}>{field("TimeControl", { placeholder: "900+10" })}</Field>
      </div>
      <div ref={rows} role="group" aria-label={t("board.saving.others")} className="grid gap-1.5">
        <span aria-hidden="true" className="font-semibold">
          {t("board.saving.others")}
        </span>
        {others.map(({ name, value }, i) => {
          const problem = nameProblem(others, i);
          const label = name.trim() ? meaning(name.trim()) : t("board.saving.otherName");
          return (
            <div key={i} data-row className="grid grid-cols-[10rem_1fr_auto] items-center gap-1.5">
              <Input list={known} aria-label={t("board.saving.otherName")} aria-invalid={!!problem} title={label} placeholder={t("board.saving.otherName")} value={name} maxLength={40} autoComplete="off" className={cn(problem && "border-destructive")} onChange={(e) => setOther(i, { name: e.target.value })} />
              <Input aria-label={label} placeholder={t("board.saving.otherValue")} value={value} maxLength={400} autoComplete="off" onChange={(e) => setOther(i, { value: e.target.value })} />
              <Button variant="ghost" size="icon" aria-label={t("board.saving.removeOther", { name: label })} title={t("board.saving.removeOther", { name: label })} onClick={() => onChange({ ...details, others: others.filter((_, at) => at !== i) })}>
                <X />
              </Button>
              {problem && (
                <span role="alert" className="col-span-full text-destructive">
                  {t(problem === "taken" ? "board.saving.otherTaken" : "board.saving.otherInvalid")}
                </span>
              )}
            </div>
          );
        })}
        <Button variant="ghost" className="justify-self-start" disabled={others.length >= MAX_OTHERS} onClick={add}>
          <Plus />
          {t("board.saving.addOther")}
        </Button>
        <datalist id={known}>
          {KNOWN.map((name) => (
            <option key={name} value={name}>
              {meaning(name)}
            </option>
          ))}
        </datalist>
      </div>
    </>
  );
}
