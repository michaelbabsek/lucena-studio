import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import { useMe } from "@/lib/me";
import { cn } from "@/lib/cn";
import { Button } from "@/ui/button";
import { Select } from "@/ui/field";
import { type Deck, type Overview, PHASES, type Phase, THEMES, type Theme } from "./training-api";
import { type Cell, calendar, dayToIso, todayOf } from "./training-logic";

const THRESHOLDS = [10, 15, 20, 30] as const;
/** Days until the next review per box, as on the server. */
const GAPS = [0, 1, 3, 7, 16, 35, 90];
const WEEKS = 26;

interface Props {
  data: Overview;
  deck: Deck;
  threshold: number;
  running: boolean;
  /** Says why there are fewer exercises than mistakes. */
  why: string;
  onThreshold: (threshold: number) => void;
  onPractise: (focus?: Phase | Theme) => void;
  onSearch: () => void;
}

export function TrainingOverview({ data, deck, threshold, running, why, onThreshold, onPractise, onSearch }: Props) {
  const { t, num } = useI18n();
  const me = useMe();
  const today = todayOf(data);
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="mx-auto grid max-w-[880px] gap-6 p-4">
        <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
          <Figure value={num(today)} label={t("training.dueToday")} note={t("training.dueSplit", { due: data.due, fresh: data.fresh })} />
          <Figure value={num(data.learned)} label={t("training.learned")} note={t(data.exercises === 1 ? "training.ofExercises.one" : "training.ofExercises", { count: data.exercises })} />
          <Figure value={num(data.streak)} label={t(data.streak === 1 ? "training.streak.one" : "training.streak.many")} note={t("training.streakNote")} />
          <Button size="large" variant="default" className="@lg:ml-auto" disabled={today === 0} onClick={() => onPractise()}>
            {t("training.practiseNow")}
          </Button>
          {why && <p className="w-full text-pretty text-muted-foreground">{why}</p>}
        </div>

        <div className="grid gap-6 @xl:grid-cols-2 @xl:gap-8">
          <div className="grid min-w-0 content-start gap-6">
            <Section title={t("training.history")}>
              <Heatmap data={data} />
            </Section>
            <Section title={t("training.byPhase")}>
              <Groups names={PHASES} data={data} onPractise={onPractise} />
            </Section>
            <Section title={t("training.source")}>
              <div className="grid justify-items-start gap-3">
                <label className="grid gap-1.5">
                  {t("training.threshold")}
                  <Select value={threshold} onChange={(e) => onThreshold(Number(e.target.value))}>
                    {THRESHOLDS.map((n) => (
                      <option key={n} value={n}>
                        {t(`training.threshold.${n}`)}
                      </option>
                    ))}
                  </Select>
                </label>
                <p className="text-muted-foreground">
                  {data.searched >= data.games ? t("training.allSearched", { games: data.games }) : t("training.searched", { count: data.searched, games: data.games })}
                  {deck === "mine" && me.length > 0 && ` ${t("training.playingAs", { names: me.join(" · ") })}`}
                </p>
                {deck === "mine" && (
                  <Button disabled={running} onClick={onSearch}>
                    {t("training.searchMore")}
                  </Button>
                )}
              </div>
            </Section>
          </div>
          <div className="grid min-w-0 content-start gap-6">
            <Section title={t("training.levels")}>
              <Levels data={data} />
            </Section>
            <Section title={t("training.byTheme")}>
              <Groups names={THEMES} data={data} onPractise={onPractise} />
            </Section>
          </div>
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 content-start gap-2.5">
      <h3 className="heading border-b border-border pb-1.5">{title}</h3>
      {children}
    </section>
  );
}

function Figure({ value, label, note }: { value: string; label: string; note: string }) {
  return (
    <div className="grid">
      <span className="font-display text-4xl leading-none font-extrabold tracking-tight">{value}</span>
      <span className="mt-1.5 font-semibold">{label}</span>
      <span className="text-muted-foreground">{note}</span>
    </div>
  );
}

const SHADES = ["var(--muted)", ...[30, 52, 76, 100].map((p) => `color-mix(in srgb, var(--primary) ${p}%, var(--card))`)];
const SIZE = 11;
const STEP = 13;

/** One square per day, a column per week, Monday on top. */
function Heatmap({ data }: { data: Overview }) {
  const { t, language, date, num } = useI18n();
  const weeks = calendar(data.activity, data.today, WEEKS);
  const total = weeks.flat().reduce((n, c) => n + c.count, 0);
  const at = (day: number, options: Intl.DateTimeFormatOptions) => new Date(day * 86_400_000).toLocaleDateString(language, { ...options, timeZone: "UTC" });
  const month = (w: Cell[]) => at(w[0]?.day ?? 0, { month: "short" });
  const [left, top] = [26, 16];
  const text = (c: Cell) => `${date(dayToIso(c.day))}: ${c.count === 0 ? t("training.dayNothing") : t("training.day", { count: c.count, solved: c.solved })}`;
  return (
    <div className="grid gap-2">
      <svg viewBox={`0 0 ${left + WEEKS * STEP} ${top + 7 * STEP}`} className="w-full max-w-[460px]" role="img" aria-label={t("training.historyLabel", { count: total })}>
        {[0, 2, 4].map((d) => (
          <text key={d} x={0} y={top + d * STEP + 9} fontSize={9} fill="var(--muted-foreground)">
            {at(4 + d, { weekday: "short" })}
          </text>
        ))}
        {weeks.map((w, i) => (
          <g key={i} transform={`translate(${left + i * STEP} ${top})`}>
            {/* The first column may show the last days of a month; its name would collide with the next one. */}
            {month(w) !== month(weeks[i - 1] ?? []) && i < WEEKS - 1 && (i > 0 || month(w) === month(weeks[2] ?? [])) && (
              <text y={-6} fontSize={9} fill="var(--muted-foreground)">
                {month(w)}
              </text>
            )}
            {w.map((c, d) => (
              <rect key={c.day} y={d * STEP} width={SIZE} height={SIZE} rx={2.5} fill={SHADES[c.level]} stroke={c.day === data.today ? "var(--foreground)" : c.level ? "none" : "var(--border)"} strokeWidth={c.day === data.today ? 1.2 : 0.6}>
                <title>{text(c)}</title>
              </rect>
            ))}
          </g>
        ))}
      </svg>
      <p className="flex max-w-[460px] flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
        <span>{t("training.historyTotal", { count: total })}</span>
        <span className="ml-auto flex items-center gap-1">
          {num(0)}
          {SHADES.map((s) => (
            <span key={s} aria-hidden="true" className="size-2.5 rounded-[2.5px] border border-border" style={{ background: s }} />
          ))}
          {num(20)}+
        </span>
      </p>
    </div>
  );
}

/** Rows start a session with just these exercises. */
function Groups<T extends Phase | Theme>({ names, data, onPractise }: { names: readonly T[]; data: Overview; onPractise: (focus: T) => void }) {
  const { t, num } = useI18n();
  const max = Math.max(1, ...names.map((n) => data.groups[n]?.count ?? 0));
  return (
    <ul className="-mx-1.5 grid">
      {names.map((name) => {
        const { count = 0, learned = 0 } = data.groups[name] ?? {};
        return (
          <li key={name}>
            <button
              type="button"
              disabled={count === 0}
              title={t("training.groupHint", { count, learned })}
              onClick={() => onPractise(name)}
              className="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_38%_28px] items-center gap-2 rounded-sm px-1.5 py-1 text-left outline-none enabled:hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:text-muted-foreground"
            >
              <span>{t(`training.group.${name}`)}</span>
              <span aria-hidden="true" className="h-2.5">
                <span className="block h-full rounded-r-[4px] bg-primary" style={{ width: `${(count / max) * 100}%` }} />
              </span>
              <span className="text-right">{num(count)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** How many exercises wait in which gap; learned ones are to the right of the line. */
function Levels({ data }: { data: Overview }) {
  const { t, num } = useI18n();
  const columns = [{ label: t("training.new"), count: data.waiting }, ...data.boxes.map((count, i) => ({ label: t("training.gap", { count: GAPS[i] ?? 0 }), count }))];
  const max = Math.max(1, ...columns.map((c) => c.count));
  return (
    <div className="grid grid-cols-8 gap-1.5 text-center">
      {columns.map((c, i) => (
        <div key={i} className="grid grid-rows-[88px_auto] gap-1">
          <div className="flex flex-col justify-end">
            <span className={cn(c.count === 0 && "text-muted-foreground")}>{num(c.count)}</span>
            <span aria-hidden="true" className="min-h-px rounded-t-[4px] bg-primary" style={{ height: `${(c.count / max) * 66}px` }} />
          </div>
          <span className="truncate text-muted-foreground" title={i === 0 ? undefined : t("training.gapHint", { count: GAPS[i - 1] ?? 0 })}>
            {c.label}
          </span>
        </div>
      ))}
    </div>
  );
}
