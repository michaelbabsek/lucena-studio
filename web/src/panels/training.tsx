import { ChevronLeft, X } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { useCollections, useRemote } from "@/lib/data";
import { fail } from "@/lib/actions";
import { useI18n } from "@/lib/i18n";
import { state } from "@/lib/state";
import { Button } from "@/ui/button";
import { Select } from "@/ui/field";
import { Message, Panel, Toolbar } from "./shared";
import { type Deck, type DeckQuery, type Phase, type Progress, type Theme, search, startSearch, stopSearch, training, watchSearch } from "./training-api";
import { PER_DAY, remaining, shortfall, todayOf } from "./training-logic";
import { TrainingOverview } from "./training-overview";
import { TrainingExercise } from "./training-exercise";
import { RepertoireTraining } from "./training-repertoire";
import { TrainingSetup } from "./training-setup";
import type { PanelProps } from "./types";

/** The repertoire, or mistakes from the user's own games. Older installations may still have the classics as well. */
export default function TrainingPanel(props: PanelProps) {
  const { params, update } = props;
  const chosen = params.options?.deck;
  const folders = useCollections().data;
  // A layout may still name them after they are gone.
  const deck = chosen === "classics" && folders && !folders.some((c) => c.sample && c.games > 0) ? "mine" : chosen;
  if (deck === "mine" || deck === "classics") return <Mistakes {...props} deck={deck} />;
  return (
    <Panel>
      <Toolbar>
        <DeckSelect value="repertoire" onChange={(next) => update({ options: { ...params.options, deck: next } })} />
      </Toolbar>
      <RepertoireTraining choice={params.options?.books} onChoose={(books) => update({ options: { ...params.options, books } })} />
    </Panel>
  );
}

function DeckSelect({ value, onChange }: { value: Deck | "repertoire"; onChange: (deck: string) => void }) {
  const { t } = useI18n();
  const classics = useCollections().data?.some((c) => c.sample && c.games > 0) || value === "classics";
  return (
    <Select className="ml-auto min-w-0 max-w-52" aria-label={t("training.deck")} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="repertoire">{t("training.repertoire")}</option>
      <option value="mine">{t("training.mine")}</option>
      {classics && <option value="classics">{t("training.classics")}</option>}
    </Select>
  );
}

function Mistakes({ params, update, deck }: PanelProps & { deck: Deck }) {
  const { t, num } = useI18n();
  const options = params.options ?? {};
  const threshold = typeof options.threshold === "number" ? options.threshold : 15;
  const view = options.view === "overview" ? "overview" : "practice";
  const set = (change: Record<string, string | number>) => update({ options: { ...options, ...change } });

  const [focus, setFocus] = useState<Phase | Theme>();
  const [setup, setSetup] = useState(false);
  const revision = state.use((s) => s.revision);
  const finished = search.use((s) => s.finished);
  const progress = search.use((s) => s.progress);
  const done = search.use((s) => s.done);
  /** More new exercises than planned for the day, until the user does something else. */
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [deck, threshold, view, focus]);
  // Counts answered exercises, so that the numbers above follow.
  const [answered, setAnswered] = useState(0);
  const query: DeckQuery = { deck, threshold };
  const overview = useRemote(`${deck} ${threshold} ${revision} ${finished} ${answered}`, (signal) => training.overview(query, signal));
  // With no threshold the backend counts every mistake it has stored.
  const all = useRemote(done || view === "overview" ? `${deck} ${revision} ${finished} ${answered}` : null, (signal) => training.overview({ deck, threshold: 0 }, signal));
  useEffect(() => void watchSearch().catch(fail), []);

  const begin = (from: Deck, games: number) => {
    setSetup(false);
    set({ deck: from, view: "practice" });
    startSearch(from, games).catch(fail);
  };
  const practise = (on?: Phase | Theme) => {
    setFocus(on);
    set({ view: "practice" });
  };

  const data = overview.data;
  const running = progress?.running ?? false;
  // The number on the button and the one above the exercise are the same one.
  const left = data ? todayOf(data, more && view === "practice") : 0;
  const less = data && shortfall(data, all.data?.exercises);
  const why = [
    less?.small && t(less.small === 1 ? "training.why.small.one" : "training.why.small.many", { count: less.small }),
    less?.daily && t("training.why.daily", { count: PER_DAY }),
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <Panel>
      <Toolbar>
        <div role="group" aria-label={t("training.view")} className="flex gap-1">
          <Button variant={view === "practice" && !setup ? "default" : "ghost"} aria-pressed={view === "practice" && !setup} onClick={() => { setSetup(false); practise(); }}>
            {t("training.practice")}
            {left > 0 && !(focus && view === "practice") && <span className="opacity-75">{num(left)}</span>}
          </Button>
          <Button variant={view === "overview" && !setup ? "default" : "ghost"} aria-pressed={view === "overview" && !setup} onClick={() => { setSetup(false); set({ view: "overview" }); }}>
            {t("training.overview")}
          </Button>
        </div>
        <DeckSelect value={deck} onChange={(next) => { setFocus(undefined); setSetup(false); set({ deck: next }); }} />
      </Toolbar>
      {progress && (running || progress.message) ? (
        <SearchBar progress={progress} />
      ) : (
        done && progress && data && all.data && (
          <div role="status" className="flex items-start gap-2 border-b border-border px-2.5 py-1.5">
            <p className="min-w-0 flex-1 text-pretty">
              <b className="font-semibold">
                {t("training.finished")} {t(progress.found === 1 ? "training.found.one" : "training.found.many", { count: progress.found })}.
              </b>{" "}
              {t(data.exercises === 1 ? "training.total.one" : "training.total.many", { count: data.exercises, today: todayOf(data) })} <span className="text-muted-foreground">{why}</span>
            </p>
            <Button variant="ghost" size="icon" aria-label={t("common.close")} onClick={() => search.set({ done: false })}>
              <X />
            </Button>
          </div>
        )
      )}
      {overview.error ? (
        <Message action={{ label: t("common.retry"), run: overview.reload }}>{t("common.failed", { reason: overview.error.message })}</Message>
      ) : !data ? (
        <Message>{t("common.loading")}</Message>
      ) : setup || (data.exercises === 0 && !running) ? (
        <>
          {setup && data.exercises > 0 && (
            <Button variant="ghost" className="m-2 mb-0 self-start" onClick={() => setSetup(false)}>
              <ChevronLeft />
              {t("training.back")}
            </Button>
          )}
          <TrainingSetup key={`${deck} ${data.names.join()}`} deck={deck} data={data} running={running} onStart={begin} />
        </>
      ) : view === "overview" ? (
        <TrainingOverview data={data} deck={deck} threshold={threshold} running={running} why={done ? "" : why} onThreshold={(n) => set({ threshold: n })} onPractise={practise} onSearch={() => setSetup(true)} />
      ) : (
        <Practice key={`${deck} ${threshold} ${focus ?? ""} ${data.names.join()}`} query={{ ...query, focus, more }} left={focus ? undefined : left} onMore={() => setMore(true)} onAnswered={() => setAnswered((n) => n + 1)} onFocus={setFocus} onOverview={() => set({ view: "overview" })} nextDue={data.nextDue === null ? null : data.nextDue - data.today} waiting={data.waiting} running={running} finished={finished} />
      )}
    </Panel>
  );
}

function SearchBar({ progress }: { progress: Progress }) {
  const { t } = useI18n();
  const rest = remaining(progress.progress, progress.seconds);
  if (!progress.running) {
    return (
      <div role="alert" className="flex items-center gap-2 border-b border-border px-2.5 py-1.5 text-destructive">
        <span className="min-w-0 flex-1">{t("training.searchFailed", { reason: progress.message ?? "" })}</span>
        <Button variant="ghost" size="icon" aria-label={t("common.close")} onClick={() => search.set({ progress: null })}>
          <X />
        </Button>
      </div>
    );
  }
  return (
    <div className="grid shrink-0 grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1.5 border-b border-border px-2.5 py-2">
      <span className="min-w-0 text-balance">
        <b className="font-semibold">{t("training.searching", { done: progress.done, games: progress.games })}</b>{" "}
        <span className="text-muted-foreground">
          {t(progress.found === 1 ? "training.found.one" : "training.found.many", { count: progress.found })}
          {rest !== null && ` · ${rest < 90 ? t("training.restSeconds", { count: rest }) : t("training.restMinutes", { count: Math.round(rest / 60) })}`}
        </span>
      </span>
      <Button size="small" onClick={() => stopSearch().catch(fail)}>
        {t("training.stop")}
      </Button>
      <div role="progressbar" aria-label={t("training.searchProgress")} aria-valuenow={Math.round(progress.progress * 100)} className="col-span-2 h-1 overflow-hidden rounded-full bg-border">
        <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${progress.progress * 100}%` }} />
      </div>
    </div>
  );
}

interface PracticeProps {
  query: DeckQuery;
  /** Missing for a group, whose number only comes with the exercise. */
  left: number | undefined;
  onMore: () => void;
  onAnswered: () => void;
  onFocus: (focus: undefined) => void;
  onOverview: () => void;
  /** Days until the next review. */
  nextDue: number | null;
  waiting: number;
  running: boolean;
  finished: number;
}

function Practice({ query, left, onMore, onAnswered, onFocus, onOverview, nextDue, waiting, running, finished }: PracticeProps) {
  const { t } = useI18n();
  const [step, setStep] = useState<{ round: number; skip?: number }>({ round: 0 });
  const next = useRemote(`${step.round} ${query.more}`, async (signal) => ({ ...(await training.next({ ...query, skip: step.skip }, signal)), round: step.round }));
  const exercise = next.data?.exercise;
  const empty = next.data !== undefined && !exercise;
  // A running search may have added the first exercise.
  useEffect(() => {
    if (empty) next.reload();
  }, [finished]);

  if (next.error) return <Message action={{ label: t("common.retry"), run: next.reload }}>{t("common.failed", { reason: next.error.message })}</Message>;
  if (!next.data) return <Message>{t("common.loading")}</Message>;
  if (!exercise) {
    if (running) return <Message>{t("training.waitForFirst")}</Message>;
    if (query.focus) return <Message action={{ label: t("training.practiseAll"), run: () => onFocus(undefined) }}>{t("training.focusDone")}</Message>;
    return (
      <div className="grid flex-1 place-content-center justify-items-center gap-3 p-6 text-center">
        <h2 className="font-display text-2xl leading-tight font-extrabold tracking-tight">{t("training.doneTitle")}</h2>
        <p className="max-w-[42ch] text-balance text-muted-foreground">
          {nextDue === null ? t("training.doneNothing") : t(nextDue === 1 ? "training.doneNext.one" : "training.doneNext.many", { count: nextDue })}
        </p>
        <div className="mt-1 flex flex-wrap justify-center gap-2">
          {waiting > 0 && (
            <Button variant="default" onClick={onMore}>
              {t("training.more")}
            </Button>
          )}
          <Button onClick={onOverview}>{t("training.toOverview")}</Button>
        </div>
      </div>
    );
  }
  return (
    <TrainingExercise
      key={`${exercise.id} ${next.data.round}`}
      exercise={exercise}
      own={query.deck === "mine"}
      left={left ?? next.data.left}
      focus={query.focus as Phase | Theme | undefined}
      onFocusEnd={() => onFocus(undefined)}
      onAnswered={onAnswered}
      onNext={() => setStep((s) => ({ round: s.round + 1, skip: exercise.id }))}
      className={cn(next.loading && "pointer-events-none")}
    />
  );
}
