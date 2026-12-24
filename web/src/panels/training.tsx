import { ChevronLeft, X } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { useRemote } from "@/lib/data";
import { fail } from "@/lib/actions";
import { useI18n } from "@/lib/i18n";
import { state } from "@/lib/state";
import { Button } from "@/ui/button";
import { Select } from "@/ui/field";
import { Message, Panel, Toolbar } from "./shared";
import { type Deck, type DeckQuery, type Phase, type Progress, type Theme, search, startSearch, stopSearch, training, watchSearch } from "./training-api";
import { remaining } from "./training-logic";
import { TrainingOverview } from "./training-overview";
import { TrainingExercise } from "./training-exercise";
import { TrainingSetup } from "./training-setup";
import type { PanelProps } from "./types";

export default function TrainingPanel({ params, update }: PanelProps) {
  const { t, num } = useI18n();
  const options = params.options ?? {};
  const deck: Deck = options.deck === "classics" ? "classics" : "mine";
  const threshold = typeof options.threshold === "number" ? options.threshold : 15;
  const view = options.view === "overview" ? "overview" : "practice";
  const set = (change: Record<string, string | number>) => update({ options: { ...options, ...change } });

  const [focus, setFocus] = useState<Phase | Theme>();
  const [setup, setSetup] = useState(false);
  const revision = state.use((s) => s.revision);
  const finished = search.use((s) => s.finished);
  const progress = search.use((s) => s.progress);
  // Counts answered exercises, so that the numbers above follow.
  const [answered, setAnswered] = useState(0);
  const query: DeckQuery = { deck, threshold };
  const overview = useRemote(`${deck} ${threshold} ${revision} ${finished} ${answered}`, (signal) => training.overview(query, signal));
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
  const today = data ? data.due + data.fresh : 0;
  return (
    <Panel>
      <Toolbar>
        <div role="group" aria-label={t("training.view")} className="flex gap-1">
          <Button variant={view === "practice" && !setup ? "default" : "ghost"} aria-pressed={view === "practice" && !setup} onClick={() => { setSetup(false); practise(); }}>
            {t("training.practice")}
            {today > 0 && <span className="opacity-75">{num(today)}</span>}
          </Button>
          <Button variant={view === "overview" && !setup ? "default" : "ghost"} aria-pressed={view === "overview" && !setup} onClick={() => { setSetup(false); set({ view: "overview" }); }}>
            {t("training.overview")}
          </Button>
        </div>
        <Select className="ml-auto max-w-40" aria-label={t("training.deck")} value={deck} onChange={(e) => { setFocus(undefined); setSetup(false); set({ deck: e.target.value }); }}>
          <option value="mine">{t("training.mine")}</option>
          <option value="classics">{t("training.classics")}</option>
        </Select>
      </Toolbar>
      {progress && (running || progress.message) && <SearchBar progress={progress} />}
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
          <TrainingSetup key={`${deck} ${data.names.join()}`} deck={deck} data={data} running={running} onStart={begin} onSaved={overview.reload} />
        </>
      ) : view === "overview" ? (
        <TrainingOverview data={data} deck={deck} threshold={threshold} running={running} onThreshold={(n) => set({ threshold: n })} onPractise={practise} onSearch={() => setSetup(true)} />
      ) : (
        <Practice key={`${deck} ${threshold} ${focus ?? ""}`} query={{ ...query, focus }} onAnswered={() => setAnswered((n) => n + 1)} onFocus={setFocus} onOverview={() => set({ view: "overview" })} nextDue={data.nextDue === null ? null : data.nextDue - data.today} waiting={data.waiting} running={running} finished={finished} />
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
  onAnswered: () => void;
  onFocus: (focus: undefined) => void;
  onOverview: () => void;
  /** Days until the next review. */
  nextDue: number | null;
  waiting: number;
  running: boolean;
  finished: number;
}

function Practice({ query, onAnswered, onFocus, onOverview, nextDue, waiting, running, finished }: PracticeProps) {
  const { t } = useI18n();
  const [step, setStep] = useState<{ round: number; skip?: number; more?: boolean }>({ round: 0 });
  const next = useRemote(`${step.round}`, async (signal) => ({ ...(await training.next({ ...query, skip: step.skip, more: step.more }, signal)), round: step.round }));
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
            <Button variant="default" onClick={() => setStep((s) => ({ round: s.round + 1, more: true }))}>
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
      left={next.data.left}
      focus={query.focus as Phase | Theme | undefined}
      onFocusEnd={() => onFocus(undefined)}
      onAnswered={onAnswered}
      onNext={() => setStep((s) => ({ ...s, round: s.round + 1, skip: exercise.id }))}
      className={cn(next.loading && "pointer-events-none")}
    />
  );
}
