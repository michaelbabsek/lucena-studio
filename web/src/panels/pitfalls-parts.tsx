// Building blocks of the pitfalls window: figures, moves and the table of what opponents answer.
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { San } from "@/ui/san";
import { movesOf } from "./engine-lines";
import { type Reply, labelled, qualityOf } from "./pitfalls-logic";
import { SYMBOLS } from "./report-score";

export const digits = (n: number, language: string) => n.toLocaleString(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const signed = (n: number, language: string) => n.toLocaleString(language, { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: "exceptZero" }).replace("-", "−");
/** Centipawns as pawns. */
export const pawns = (centipawns: number, language: string) => digits(centipawns / 100, language).replace("-", "−");
export const share = (percent: number, num: (n: number) => string) => (percent > 0 && percent < 1 ? "< 1" : num(Math.round(percent)));

/** Heads the entries that only fill up a list. */
export function QuietHeading({ children }: { children: string }) {
  return <li className="border-b border-border bg-muted/60 px-2.5 py-0.5 text-[11px] text-muted-foreground">{children}</li>;
}

/** A number with an icon or a short word instead of a sentence. `label` is read out, `hint` explains it. */
export function Figure({ label, hint, icon, shown, className, children }: { label: string; hint?: string; icon?: ReactNode; /** Shows the label as text. */ shown?: boolean; className?: string; children: ReactNode }) {
  return (
    <span title={hint ? `${label}: ${hint}` : label} className={cn("inline-flex items-center gap-1 whitespace-nowrap tabular-nums [&_svg]:size-3 [&_svg]:shrink-0", className)}>
      {icon && (
        <span aria-hidden="true" className="text-muted-foreground">
          {icon}
        </span>
      )}
      <span className={shown ? "text-muted-foreground" : "sr-only"}>{label}</span>
      <span>{children}</span>
    </span>
  );
}

/** ?!, ? or ??, nothing for sound moves. */
export function Mark({ reply }: { reply: Reply }) {
  const { t } = useI18n();
  const quality = qualityOf(reply);
  const symbol = SYMBOLS[quality]?.text;
  return symbol ? <strong title={t(`pitfalls.quality.${quality as "inaccuracy" | "mistake" | "blunder"}`)}>{symbol}</strong> : null;
}

/**
 * Moves as buttons with `data-moves`: a click handler around them reads which moves to show on the board.
 * `current` is the number of moves that are on the board.
 */
export function Moves({ fen, ucis, from = 0, strong, current }: { fen: string; ucis: string[]; from?: number; strong?: boolean; current?: number }) {
  return labelled(fen, ucis, from).map((m, i) => {
    const here = current === from + i + 1;
    return (
      <button
        key={i}
        type="button"
        aria-current={here || undefined}
        {...movesOf(ucis.slice(0, from + i + 1))}
        className={cn(
          "h-5 cursor-pointer rounded-sm px-[3px] whitespace-nowrap outline-none hover:bg-selected focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          strong && "font-semibold",
          here && "bg-primary text-primary-foreground hover:bg-primary",
        )}
      >
        {m.label}
        <San san={m.san} />
      </button>
    );
  });
}

/** The same without buttons, for places that are a button themselves. */
export function MoveText({ fen, ucis }: { fen: string; ucis: string[] }) {
  return labelled(fen, ucis).map((m, i) => (
    <span key={i} className="mr-1.5">
      {m.label}
      <San san={m.san} />
    </span>
  ));
}

/** What opponents answer after `before`: how often, what it gives away, and the best reply to it. */
export function Replies({ fen, before, replies, next, current }: { fen: string; before: string[]; replies: Reply[]; /** The answer with which the line goes on. */ next?: string; /** The answer that is on the board. */ current?: string }) {
  const { t, num, language } = useI18n();
  const head = "px-1 py-0.5 text-left text-[11px] font-normal text-muted-foreground";
  return (
    <table className="w-full max-w-3xl table-fixed border-collapse">
      <thead>
        <tr>
          <th scope="col" className={cn(head, "w-25 pl-2.5")}>{t("pitfalls.col.reply")}</th>
          <th scope="col" className={head}>{t("pitfalls.col.share")}</th>
          <th scope="col" className={cn(head, "w-15 text-right")} title={t("pitfalls.lossHint")}>{t("pitfalls.col.loss")}</th>
          <th scope="col" className={cn(head, "w-21 pr-2.5 pl-3")}>{t("pitfalls.col.answer")}</th>
        </tr>
      </thead>
      <tbody>
        {replies.map((reply) => {
          const played = [...before, reply.uci];
          const wrong = !!SYMBOLS[qualityOf(reply)];
          return (
            <tr key={reply.uci} className={cn("h-6 border-t border-border/60 hover:bg-muted/60", reply.uci === current && "bg-selected")}>
              <td className="pl-2 whitespace-nowrap">
                <Moves fen={fen} ucis={played} from={before.length} strong={reply.uci === next} /> <Mark reply={reply} />
              </td>
              <td className="px-1">
                <span className="flex items-center gap-2">
                  <span aria-hidden="true" className="h-2 min-w-0 flex-1 overflow-hidden rounded-[3px] bg-border">
                    <span className={cn("block h-full", wrong ? "bg-(--data-maia)" : "bg-muted-foreground/60")} style={{ width: `${reply.percent}%` }} />
                  </span>
                  <span className="w-10 shrink-0 text-right tabular-nums">{t("pitfalls.percent", { percent: share(reply.percent, num) })}</span>
                </span>
              </td>
              <td className="px-1 text-right whitespace-nowrap tabular-nums">
                {reply.best ? (
                  <span title={t("pitfalls.best")} aria-label={t("pitfalls.best")} role="img">
                    ✓
                  </span>
                ) : (
                  t("pitfalls.percent", { percent: signed(-reply.loss, language) })
                )}
              </td>
              <td className="pr-2 pl-2 whitespace-nowrap">{reply.answer && wrong && <Moves fen={fen} ucis={[...played, reply.answer.uci]} from={played.length} strong />}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
