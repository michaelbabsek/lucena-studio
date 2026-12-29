import { X } from "lucide-react";
import { details, removeJobs } from "@/dialogs/jobs";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { type ImportJob, openDialog, state } from "@/lib/state";
import { Button } from "@/ui/button";

/** Running and finished imports. */
export function Jobs() {
  const { t } = useI18n();
  const jobs = state.use((s) => s.jobs);
  if (!jobs.length) return null;
  return (
    <ul aria-label={t("games.imports")} className="max-h-52 overflow-y-auto border-b border-border">
      {jobs.map((job) => (
        <JobEntry key={job.id} job={job} />
      ))}
    </ul>
  );
}

function JobEntry({ job }: { job: ImportJob }) {
  const { t, percent } = useI18n();
  const share = percent(job.progress, 1);
  const phase = details.use((s) => s.of[job.id]?.phase ?? "running");
  /** Games are read or collected before the backend stores them. */
  const preparing = !job.done && phase !== "running";
  const problems = [
    job.duplicates > 0 && t("games.jobDuplicates", { count: job.duplicates }),
    job.failed > 0 && t("games.jobFailed", { count: job.failed }),
  ].filter(Boolean);
  return (
    <li className="px-3 py-2.5 not-first:border-t not-first:border-border">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{t(job.message ? "games.jobStopped" : job.done ? "games.jobDone" : phase === "waiting" ? "games.jobWaiting" : preparing ? "games.jobPreparing" : "games.jobRunning")}</p>
          <p className="truncate text-muted-foreground" title={job.name}>
            {job.name}
          </p>
        </div>
        {job.done && (
          <Button variant="ghost" size="icon" className="-mt-0.5 -mr-1.5 size-6" aria-label={t("games.jobDismiss", { name: job.name })} onClick={() => removeJobs([job.id])}>
            <X />
          </Button>
        )}
      </div>
      {!job.done && (
        <div role="progressbar" aria-label={job.name} aria-valuenow={preparing ? undefined : share} aria-valuemin={0} aria-valuemax={100} className="my-1.5 h-1.5 overflow-hidden rounded-full bg-border">
          <div className={cn("h-full bg-primary transition-[width] duration-200", preparing && "animate-pulse", phase === "waiting" && "hidden")} style={{ width: preparing ? "100%" : `${share}%` }} />
        </div>
      )}
      <p className="text-muted-foreground">
        {!preparing && [t("games.jobImported", { count: job.imported }), ...problems].join(", ")}
        {(job.failed > 0 || job.message) && (
          <button type="button" className="ml-1.5 cursor-pointer rounded font-medium text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => openDialog({ type: "job", id: job.id })}>
            {t("games.jobDetails")}
          </button>
        )}
      </p>
    </li>
  );
}
