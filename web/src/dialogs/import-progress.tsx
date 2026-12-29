import { Check, ChevronRight, Download, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { download } from "@/lib/actions";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import type { ImportJob } from "@/lib/state";
import { Button } from "@/ui/button";
import type { Details } from "./jobs";

/** Without a value the length of the work is unknown. */
export function Bar({ value, label, className }: { value: number | null; label: string; className?: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value === null ? undefined : Math.round(value * 100)} className={cn("h-1.5 overflow-hidden rounded-full bg-border", className)}>
      <div className={cn("h-full rounded-full bg-primary transition-[width] duration-200", value === null && "w-1/4 animate-pulse")} style={value === null ? undefined : { width: `${value * 100}%` }} />
    </div>
  );
}

/** The three possible outcomes of a game, always in this order. */
export function Tally({ imported, duplicates, failed, running }: { imported: number; duplicates: number; failed: number; running?: boolean }) {
  const { t, num } = useI18n();
  const cells = [
    { label: t("dialogs.job.imported"), value: imported, tone: "" },
    { label: t("dialogs.job.duplicates"), value: duplicates, tone: "text-muted-foreground" },
    { label: t("dialogs.job.failed"), value: failed, tone: failed ? "text-destructive" : "text-muted-foreground" },
  ];
  return (
    <dl className="grid grid-cols-3 divide-x divide-border border-y border-border py-2.5" aria-busy={running}>
      {cells.map((c) => (
        <div key={c.label} className="flex min-w-0 flex-col-reverse justify-end gap-0.5 px-2.5 first:pl-0 sm:px-4">
          <dt className="text-muted-foreground">{c.label}</dt>
          <dd className={cn("font-display text-lg leading-7 sm:text-[26px] font-extrabold tracking-tight", c.tone)}>{num(c.value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The backend explains itself in English; the usual reasons are put into the user's language here. */
export function useReason() {
  const { t } = useI18n();
  return (reason: string) => {
    const move = /^illegal move (.+)$/.exec(reason)?.[1];
    if (move) return t("dialogs.reason.illegal", { move });
    const variant = /^variant (.+) is not supported$/.exec(reason)?.[1];
    if (variant) return t("dialogs.reason.variant", { variant });
    if (reason === "no moves") return t("dialogs.reason.noMoves");
    return reason;
  };
}

const cell = (value: string | number) => {
  // A leading = + - @ would run as a formula in a spreadsheet.
  const text = String(value).replace(/^[=+\-@\t]/, "'$&");
  return `"${text.replaceAll('"', '""')}"`;
};
export const errorTable = (rows: (string | number)[][]) => `\ufeff${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;

export function ExportErrors({ jobs }: { jobs: ImportJob[] }) {
  const { t } = useI18n();
  const reason = useReason();
  const save = () => {
    const head = [t("dialogs.errors.file"), t("dialogs.errors.game"), t("dialogs.errors.players"), t("dialogs.errors.reason")];
    const rows = jobs.flatMap((j) => j.errors.map((e) => [j.name, e.game, e.label, reason(e.reason)]));
    download(`${t("dialogs.errors.name")}.csv`, new Blob([errorTable([head, ...rows])], { type: "text/csv" }));
  };
  return (
    <Button onClick={save}>
      <Download />
      {t("dialogs.errors.export")}
    </Button>
  );
}

function Errors({ job }: { job: ImportJob }) {
  const { t, num } = useI18n();
  const reason = useReason();
  return (
    <div className="max-h-56 overflow-auto rounded-md border border-border">
      <table className="w-full text-left">
        <thead className="sticky top-0 bg-muted">
          <tr>
            {[t("dialogs.errors.game"), t("dialogs.errors.players"), t("dialogs.errors.reason")].map((h, i) => (
              <th key={h} scope="col" className={cn("heading px-2.5 py-1.5", i === 0 && "w-0 text-right")}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {job.errors.map((e, i) => (
            <tr key={i} className="border-t border-border align-top">
              <td className="px-2.5 py-1 text-right text-muted-foreground">{num(e.game)}</td>
              <td className="px-2.5 py-1">{e.label || t("dialogs.unknownGame")}</td>
              <td className="px-2.5 py-1 break-words">{reason(e.reason)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {job.failed > job.errors.length && <p className="border-t border-border px-2.5 py-1.5 text-muted-foreground">{t("dialogs.errors.more", { count: job.errors.length })}</p>}
    </div>
  );
}

export function JobRow({ job, phase, single }: { job: ImportJob; phase: Details["phase"]; single: boolean }) {
  const { t, num } = useI18n();
  const [open, setOpen] = useState(single);
  const trouble = !!job.message || job.failed > 0;
  const status = job.done
    ? [
        t("dialogs.job.rowNew", { count: job.imported }),
        job.duplicates > 0 && t("dialogs.job.rowDuplicates", { count: job.duplicates }),
        job.failed > 0 && t("dialogs.job.rowFailed", { count: job.failed }),
      ].filter(Boolean).join(", ")
    : phase === "running" && job.progress > 0
      ? `${num(Math.round(job.progress * 100))} %`
      : t(`dialogs.phase.${phase}`);
  return (
    <li className="grid gap-1.5 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        {job.done && (trouble ? <TriangleAlert className="size-3.5 shrink-0 text-destructive" /> : <Check className="size-3.5 shrink-0 text-good" />)}
        <span className={cn("min-w-0 flex-1 basis-40 truncate", single && "font-semibold")} title={job.name}>{job.name}</span>
        <span className="text-muted-foreground">{status}</span>
        {job.failed > 0 && job.errors.length > 0 && !single && (
          <Button size="small" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
            <ChevronRight className={cn("transition-transform", open && "rotate-90")} />
            {t("dialogs.errors.show")}
          </Button>
        )}
      </div>
      {!job.done && phase !== "waiting" && <Bar label={job.name} value={phase === "running" ? job.progress : null} />}
      {job.message && <p className="text-destructive">{job.message}</p>}
      {open && job.errors.length > 0 && <Errors job={job} />}
    </li>
  );
}
