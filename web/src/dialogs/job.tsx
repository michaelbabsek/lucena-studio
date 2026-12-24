import { useEffect } from "react";
import { useI18n } from "@/lib/i18n";
import { openDialog, state } from "@/lib/state";
import { openPanel } from "@/workspace/dock";
import { Button } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { ExportErrors, JobRow, Tally } from "./import-progress";
import { batchOf, details, skipWaiting, totals } from "./jobs";

export function showGames(collection: number) {
  state.set({ selection: { source: "mine", filter: { collection } } });
  openDialog(null);
  openPanel("games");
}

export default function JobDialog({ id }: { id: number }) {
  const { t } = useI18n();
  const jobs = state.use((s) => s.jobs);
  const of = details.use((s) => s.of);
  const batch = batchOf(id, jobs, of);
  const gone = !batch.length;
  useEffect(() => {
    if (gone) openDialog(null);
  }, [gone]);
  if (gone) return null;
  const close = () => openDialog(null);
  const done = batch.filter((j) => j.done).length;
  const finished = done === batch.length;
  const waiting = batch.filter((j) => !j.done && of[j.id]?.phase === "waiting").length;
  const sum = totals(batch);
  const collection = batch.map((j) => of[j.id]?.collection).find(Boolean);
  const title = !finished ? t("dialogs.job.running") : sum.imported ? t("dialogs.job.done") : batch.some((j) => j.message) ? t("dialogs.job.trouble") : t("dialogs.job.nothing");
  return (
    <Dialog
      wide
      title={title}
      description={finished ? undefined : batch.length > 1 ? t("dialogs.job.files", { number: Math.min(done + 1, batch.length), count: batch.length }) : t("dialogs.job.background")}
      onClose={close}
      footer={
        <div className="flex flex-1 flex-wrap justify-end gap-2">
          {sum.failed > 0 && finished && <ExportErrors jobs={batch} />}
          {waiting > 0 && <Button onClick={() => skipWaiting(id)}>{t("dialogs.job.skip")}</Button>}
          <span className="flex-1" />
          <Button onClick={close}>{finished ? t("common.close") : t("dialogs.job.hide")}</Button>
          {finished && !!collection && (
            <Button variant="default" onClick={() => showGames(collection)}>{t("dialogs.job.show")}</Button>
          )}
        </div>
      }
    >
      <Tally {...sum} running={!finished} />
      <ul className="divide-y divide-border" aria-live="polite">
        {batch.map((job) => (
          <JobRow key={job.id} job={job} phase={of[job.id]?.phase ?? "waiting"} single={batch.length === 1} />
        ))}
      </ul>
      {finished && sum.duplicates > 0 && <p className="text-muted-foreground">{t("dialogs.job.duplicatesHint")}</p>}
    </Dialog>
  );
}
