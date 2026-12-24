import { useVirtualizer } from "@tanstack/react-virtual";
import { Download, X } from "lucide-react";
import { useRef, useState } from "react";
import { download, fail, openPgn } from "@/lib/actions";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/ui/button";
import { San } from "@/ui/san";
import { type Answer, type Side, linePgn, moveLabel, repertoire } from "./repertoire-data";
import { Line } from "./repertoire-parts";
import { Footer, Message } from "./shared";

const ROW = 45;

/** Everything that was fixed for one colour. */
export function Answers({ answers, side, onRemove, onUnadopt, onGaps }: { answers: Answer[]; side: Side; onRemove: (answer: Answer) => void; onUnadopt: () => void; onGaps: () => void }) {
  const { t } = useI18n();
  const scroller = useRef<HTMLDivElement>(null);
  const rows = useVirtualizer({ count: answers.length, getScrollElement: () => scroller.current, estimateSize: () => ROW, overscan: 12 });
  const [sure, setSure] = useState(false);
  const adopted = answers.filter((a) => a.adopted).length;
  const fixed = answers.filter((a) => a.answer).length;
  const save = () => repertoire.pgn(side).then((pgn) => download(`repertoire-${side}.pgn`, pgn), fail);

  if (!answers.length) return <Message action={{ label: t("repertoire.toGaps"), run: onGaps }}>{t(side === "white" ? "repertoire.emptyWhite" : "repertoire.emptyBlack")}</Message>;
  return (
    <>
      <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_84px_28px] gap-2 border-b border-border px-3 py-1">
        <span className="heading">{t("repertoire.position")}</span>
        <span className="heading">{t("repertoire.answer")}</span>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <ul className="relative" style={{ height: rows.getTotalSize() }}>
          {rows.getVirtualItems().map((row) => {
            const a = answers[row.index];
            if (!a) return null;
            return (
              <li
                key={a.fen}
                className="absolute inset-x-0 top-0 grid grid-cols-[minmax(0,1fr)_84px_28px] items-center gap-2 border-b border-border px-3 hover:bg-muted"
                style={{ height: ROW, transform: `translateY(${row.start}px)` }}
              >
                <button
                  type="button"
                  title={t("repertoire.open")}
                  onClick={() => openPgn(linePgn(a.line, a.answer), { ply: a.line.length, flipped: side === "black" })}
                  className="min-w-0 cursor-pointer rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="block truncate">{a.line.length ? <Line moves={a.line} tail={10} /> : t("repertoire.start")}</span>
                  <span className="block truncate text-muted-foreground">{a.opening?.name ?? " "}</span>
                </button>
                <span className="min-w-0">
                  {a.answer ? (
                    <strong className="block truncate">
                      {moveLabel(a.line.length, true)}
                      <San san={a.answer.san} />
                    </strong>
                  ) : (
                    <span className="text-muted-foreground">{t("repertoire.notImportant")}</span>
                  )}
                  {a.adopted && <span className="block truncate text-muted-foreground">{t("repertoire.fromGames")}</span>}
                </span>
                <Button variant="ghost" size="icon" aria-label={t("repertoire.remove")} title={t("repertoire.remove")} onClick={() => onRemove(a)}>
                  <X aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
      <Footer className="flex-wrap">
        <span className="mr-auto">{t("repertoire.summary", { answers: fixed, dismissed: answers.length - fixed })}</span>
        {adopted > 0 && (
          <Button
            variant={sure ? "destructive" : "ghost"}
            onBlur={() => setSure(false)}
            onClick={() => {
              if (sure) onUnadopt();
              setSure(!sure);
            }}
          >
            {sure ? t("repertoire.unadoptConfirm", { count: adopted }) : t("repertoire.unadopt")}
          </Button>
        )}
        <Button onClick={save} disabled={!fixed}>
          <Download aria-hidden="true" />
          {t("repertoire.export")}
        </Button>
      </Footer>
    </>
  );
}
