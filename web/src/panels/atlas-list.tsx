import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { San } from "@/ui/san";
import { ResultBar, type Versus } from "./atlas-detail";
import { type Cell, lineTo, moveNumber, share } from "./atlas-tree";

interface ListProps {
  cells: Cell[];
  fen: string;
  versus: Versus | null;
  onCurrent: (index: number) => void;
  onOpen: (index: number) => void;
}

/** The same tree as rows: every number can be read, and branches unfold in place. */
export function AtlasList({ cells, fen, versus, onCurrent, onOpen }: ListProps) {
  const { t, num } = useI18n();
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const rows = cells.filter((c) => lineTo(cells, c.index).slice(0, -1).every((p) => open.has(p.index)));
  const toggle = (index: number) => {
    const next = new Set(open);
    if (!next.delete(index)) next.add(index);
    setOpen(next);
  };
  const part = (value: number | null) => (value === null ? "–" : share(value));
  const number = "px-2 text-right whitespace-nowrap";
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <table className="w-full border-collapse">
        <thead className="sticky top-0 z-1 bg-card shadow-[inset_0_-1px_0_var(--border)]">
          <tr className="heading h-7 [&>th]:px-2">
            <th className="text-left">{t("atlas.move")}</th>
            <th className="hidden text-left @xl:table-cell">{t("atlas.opening")}</th>
            <th className="text-right">{t("common.games")}</th>
            {versus ? (
              <>
                <th className="max-w-24 truncate text-right">{versus.first}</th>
                <th className="max-w-24 truncate text-right">{versus.second}</th>
              </>
            ) : (
              <>
                <th className="text-right">{t("atlas.part")}</th>
                <th className="w-[34%] text-left">{t("atlas.results")}</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            const expanded = open.has(c.index);
            return (
              <tr key={c.index} className="h-7 border-b border-border/50 hover:bg-muted" onPointerEnter={() => onCurrent(c.index)}>
                <td className="pr-2" style={{ paddingLeft: 4 + c.depth * 14 }}>
                  <span className="flex items-center">
                    <button
                      type="button"
                      className={cn("grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring", !c.children.length && "invisible")}
                      aria-expanded={expanded}
                      aria-label={t(expanded ? "atlas.collapse" : "atlas.expand", { move: c.san })}
                      onClick={() => toggle(c.index)}
                    >
                      <ChevronRight className={cn("size-3.5 transition-transform", expanded && "rotate-90")} />
                    </button>
                    <button
                      type="button"
                      className="cursor-pointer rounded-md px-1 font-semibold whitespace-nowrap outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      title={t("atlas.zoom")}
                      onFocus={() => onCurrent(c.index)}
                      onClick={() => onOpen(c.index)}
                    >
                      {moveNumber(fen, c.depth).label}
                      <San san={c.san} />
                    </button>
                  </span>
                </td>
                <td className="hidden max-w-0 truncate px-2 text-muted-foreground @xl:table-cell" title={c.name}>
                  {c.label}
                </td>
                <td className={number}>{num(c.games)}</td>
                {versus ? (
                  <>
                    <td className={number}>{part(versus.swapped ? c.otherShare : c.share)}</td>
                    <td className={number}>{part(versus.swapped ? c.share : c.otherShare)}</td>
                  </>
                ) : (
                  <>
                    <td className={number}>{part(c.share)}</td>
                    <td className="px-2">
                      <ResultBar results={c.results} />
                    </td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
