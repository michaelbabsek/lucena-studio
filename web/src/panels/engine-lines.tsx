import { ChevronDown, CornerDownLeft, ListPlus } from "lucide-react";
import { type KeyboardEvent, type ReactNode, memo, useMemo } from "react";
import { cn } from "@/lib/cn";
import { type Line, formatScore, whiteShare } from "@/lib/engine";
import { describeLine } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { San } from "@/ui/san";
import { ScoreChip } from "@/ui/score";
import { curve } from "./engine-logic";

/** Marks an element that stands for a sequence of moves: pointing at it shows the board, clicking plays it. */
export const movesOf = (ucis: string[]) => ({ "data-moves": ucis.join(" ") });

/** One tab stop per variation, arrow keys inside. Board shortcuts stay silent meanwhile. */
export function moveFocus(e: KeyboardEvent<HTMLElement>) {
  const target = (e.target as Element).closest<HTMLElement>("[data-moves]");
  if (!target) return;
  const row = target.closest("[data-row]");
  const inRow = [...(row?.querySelectorAll<HTMLElement>("[data-moves]") ?? [])];
  const rows = [...e.currentTarget.querySelectorAll("[data-row]")].filter((r) => r.querySelector("[data-moves]"));
  const at = inRow.indexOf(target);
  const other = (step: number) => rows[rows.indexOf(row as Element) + step]?.querySelector<HTMLElement>("[data-moves]");
  const next = { ArrowRight: () => inRow[at + 1], ArrowLeft: () => inRow[at - 1], Home: () => inRow[0], End: () => inRow.at(-1), ArrowDown: () => other(1), ArrowUp: () => other(-1) }[e.key];
  if (!next) return;
  e.preventDefault();
  e.stopPropagation();
  next()?.focus();
}

interface RowProps {
  fen: string;
  line: Line | undefined;
  open: boolean;
  /** Without actions the moves belong to a position that is not on the board. */
  actions?: { play: (ucis: string[]) => void; insert: (line: Line, ucis: string[]) => void };
  onOpen: () => void;
}

export const LineRow = memo(
  function LineRow({ fen, line, open, actions, onOpen }: RowProps) {
    const { t } = useI18n();
    const pv = line?.pv.join(" ") ?? "";
    const moves = useMemo(() => describeLine(fen, pv ? pv.split(" ") : [], open ? 30 : 14), [fen, pv, open]);
    const ucis = moves.map((m) => m.uci);
    if (!line)
      return (
        <li className="flex h-9 shrink-0 items-center gap-2.5 border-b border-border px-2.5" aria-hidden="true">
          <span className="h-2 w-13 rounded-full bg-muted" />
          <span className="h-2 flex-1 rounded-full bg-muted" />
        </li>
      );
    const share = Math.round(whiteShare(line.cp, line.mate));
    return (
      <li data-row className={cn("group flex shrink-0 gap-2.5 border-b border-border px-2.5 hover:bg-muted/60", open ? "h-19 items-start py-2" : "h-9 items-center")}>
        <ScoreChip
          value={line}
          className="w-13 shrink-0"
          title={line.mate !== null ? t(line.mate > 0 ? "engine.whiteMatesIn" : "engine.blackMatesIn", { count: Math.abs(line.mate) }) : t("engine.expected", { percent: share })}
        />
        <span
          className={cn("min-w-0 flex-1", open ? "max-h-full overflow-y-auto" : "overflow-hidden whitespace-nowrap [mask-image:linear-gradient(to_right,#000_calc(100%-20px),transparent)]")}
          onBlur={(e) => {
            e.currentTarget.scrollLeft = 0;
          }}
        >
          {moves.map((m, i) => (
            <button
              key={i}
              type="button"
              tabIndex={i ? -1 : 0}
              {...movesOf(ucis.slice(0, i + 1))}
              className={cn(
                "h-5 rounded-sm px-[3px] outline-none hover:bg-selected focus-visible:bg-selected focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                actions ? "cursor-pointer" : "cursor-default",
                i === 0 && "font-semibold",
              )}
            >
              {m.label}
              <San san={m.san} />
            </button>
          ))}
        </span>
        <span className="flex h-6 w-0 shrink-0 overflow-hidden group-focus-within:w-auto group-hover:w-auto @lg:w-auto @lg:opacity-60 @lg:group-focus-within:opacity-100 @lg:group-hover:opacity-100">
          {actions && ucis[0] && (
            <>
              <Action label={t("engine.playMove", { move: moves[0]?.san ?? "" })} onClick={() => actions.play(ucis.slice(0, 1))}>
                <CornerDownLeft />
              </Action>
              <Action label={t("engine.insert")} onClick={() => actions.insert(line, ucis)}>
                <ListPlus />
              </Action>
            </>
          )}
          <Action label={t(open ? "engine.less" : "engine.more")} expanded={open} onClick={onOpen}>
            <ChevronDown className={cn("transition-transform", open && "rotate-180")} />
          </Action>
        </span>
      </li>
    );
  },
  // Updates arrive several times a second, most of them only with new counters.
  (a, b) =>
    a.fen === b.fen &&
    a.open === b.open &&
    a.actions === b.actions &&
    a.onOpen === b.onOpen &&
    a.line?.cp === b.line?.cp &&
    a.line?.mate === b.line?.mate &&
    a.line?.depth === b.line?.depth &&
    a.line?.pv.join() === b.line?.pv.join(),
);

function Action({ label, expanded, onClick, children }: { label: string; expanded?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-expanded={expanded}
      onClick={onClick}
      className="grid size-6 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none hover:bg-border hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-3.5"
    >
      {children}
    </button>
  );
}

const WIDTH = 76;
const HEIGHT = 20;

/** How the evaluation changed from depth to depth. */
export function Trace({ trace, family }: { trace: Line[]; family: string }) {
  const { t } = useI18n();
  if (trace.length < 2) return null;
  const { points, zero } = curve(trace, WIDTH, HEIGHT);
  const [x, y] = points.at(-1) as [number, number];
  const label = t("engine.trace", { list: trace.slice(-8).map((l) => `${l.depth}: ${formatScore(l)}`).join(", ") });
  return (
    <svg role="img" aria-label={label} width={WIDTH} height={HEIGHT} className="shrink-0">
      <title>{label}</title>
      <line x1={0} x2={WIDTH} y1={zero} y2={zero} stroke="var(--border)" />
      <polyline points={points.map((p) => p.join()).join(" ")} fill="none" stroke={`var(--data-${family})`} strokeWidth={1.5} strokeLinejoin="round" />
      <circle cx={x} cy={y} r={2} fill={`var(--data-${family})`} />
    </svg>
  );
}
