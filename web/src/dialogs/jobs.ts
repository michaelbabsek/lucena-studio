// Imports run here, outside of the dialogs, so that they go on when a dialog is closed. `state.jobs` mirrors them.
import { api, ApiError, type JobState, type Target } from "@/lib/api";
import { text } from "@/lib/i18n";
import { type ImportJob, notify, refresh, state } from "@/lib/state";
import { createStore } from "@/lib/store";
import { type Source, SourceError, contentOf } from "./import-source";

export interface Details {
  /** Files chosen together share a batch, named after the first job. */
  batch: number;
  collection: number;
  phase: "waiting" | "reading" | "loading" | "running";
}
export const details = createStore<{ of: Record<number, Details> }>({ of: {} });
export const describe = (id: number, change: Partial<Details>) =>
  details.set((s) => (s.of[id] ? { of: { ...s.of, [id]: { ...s.of[id], ...change } } } : {}));

let lastId = 0;
export function addJobs(names: string[], collection: number, phase: Details["phase"] = "waiting"): number[] {
  const batch = lastId + 1;
  const jobs = names.map((name): ImportJob => ({ id: ++lastId, name, progress: 0, imported: 0, duplicates: 0, failed: 0, errors: [], done: false, message: null }));
  details.set((s) => ({ of: { ...s.of, ...Object.fromEntries(jobs.map((j): [number, Details] => [j.id, { batch, collection, phase }])) } }));
  // Finished imports make room as soon as something new starts.
  state.set((s) => ({ jobs: [...s.jobs.filter((j) => !j.done), ...jobs] }));
  return jobs.map((j) => j.id);
}
export const updateJob = (id: number, change: Partial<ImportJob>) => state.set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...change } : j)) }));
export const removeJobs = (ids: number[]) => state.set((s) => ({ jobs: s.jobs.filter((j) => !ids.includes(j.id)) }));
export const jobOf = (id: number) => state.get().jobs.find((j) => j.id === id);
export const batchOf = (id: number, jobs: ImportJob[], of: Record<number, Details>) => jobs.filter((j) => of[j.id] && of[j.id]?.batch === of[id]?.batch);

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Polls that may fail in a row, about ten seconds, before an import counts as lost. */
const PATIENCE = 30;

let line: Promise<unknown> = Promise.resolve();
/** Sends PGN to the backend and follows it until it is stored. Imports run one after the other. */
export function importPgn(collection: number, keepDuplicates: boolean, data: Blob | string, onState: (s: JobState) => void, target: Target = "mine"): Promise<JobState> {
  const run = async () => {
    const { job } = await api.startImport(collection, keepDuplicates, data, target);
    for (let misses = 0, wait = 60; ; wait = Math.min(wait * 1.6, 350)) {
      await pause(wait);
      try {
        const now = await api.job(job);
        misses = 0;
        onState(now);
        if (now.done) return now;
      } catch (e) {
        if (e instanceof ApiError || ++misses > PATIENCE) throw e;
      }
    }
  };
  const result = line.then(run, run);
  line = result.catch(() => undefined);
  return result;
}

let files: Promise<unknown> = Promise.resolve();
/** Queues the files and returns the id of the first job. */
export function startImports(collection: number, keepDuplicates: boolean, sources: Source[]): number {
  const ids = addJobs(sources.map((s) => s.name), collection);
  sources.forEach((source, i) => {
    files = files.then(() => runFile(ids[i] as number, source, collection, keepDuplicates));
  });
  return ids[0] as number;
}

async function runFile(id: number, source: Source, collection: number, keepDuplicates: boolean) {
  if (!jobOf(id)) return;
  try {
    describe(id, { phase: "reading" });
    const data = await contentOf(source).catch(() => {
      throw new SourceError("unreadable");
    });
    describe(id, { phase: "running" });
    const { message, ...result } = await importPgn(collection, keepDuplicates, data, ({ imported, duplicates, failed, errors, progress }) =>
      updateJob(id, { imported, duplicates, failed, errors, progress }),
    );
    updateJob(id, { ...result, progress: 1, message: message ? text("dialogs.job.stopped") : null });
  } catch (e) {
    const reason = e instanceof SourceError ? text(`dialogs.problem.${e.problem}`) : e instanceof ApiError ? e.message : text("dialogs.job.lost");
    updateJob(id, { done: true, message: reason });
  }
  refresh();
  announce(id);
}

/** Removes the files of a batch that have not started yet. */
export function skipWaiting(id: number) {
  const { of } = details.get();
  removeJobs(batchOf(id, state.get().jobs, of).flatMap((j) => (of[j.id]?.phase === "waiting" ? [j.id] : [])));
}

export const totals = (jobs: ImportJob[]) => ({
  imported: jobs.reduce((n, j) => n + j.imported, 0),
  duplicates: jobs.reduce((n, j) => n + j.duplicates, 0),
  failed: jobs.reduce((n, j) => n + j.failed, 0),
});

/** Reports a finished batch, unless its dialog is open and shows it anyway. */
export function announce(id: number) {
  const { jobs, dialog } = state.get();
  const { of } = details.get();
  const batch = batchOf(id, jobs, of);
  if (batch.some((j) => !j.done) || (dialog?.type === "job" && of[dialog.id]?.batch === of[id]?.batch)) return;
  const trouble = batch.find((j) => j.message);
  if (trouble) notify(`${trouble.name}: ${trouble.message}`, true);
  else notify(text("dialogs.job.notice", totals(batch)));
}

// Closing the page would end the upload and forget the files that are still waiting.
window.addEventListener("beforeunload", (e) => {
  if (state.get().jobs.some((j) => !j.done)) e.preventDefault();
});
