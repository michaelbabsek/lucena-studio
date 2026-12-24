import { type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, memo, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { San } from "@/ui/san";
import { useGames } from "./atlas-detail";
import { type Cell, lineTo, moveNumber, share } from "./atlas-tree";

type Fill = { background: string; color: string } | null;

/** The visible part of the picture: first column, and the vertical range as shares. */
interface View {
  column: number;
  top: number;
  height: number;
}

const WHOLE: View = { column: 0, top: 0, height: 1 };
const DURATION = 260;
/** Thinner cells are left out, their parent shows that something follows. */
const THINNEST = 1.6;

const viewOf = (cell: Cell | undefined): View => (cell ? { column: cell.depth + 1, top: cell.top, height: cell.height } : WHOLE);

function between(a: View, b: View, t: number): View {
  // Equal ratios per frame look like steady zooming; the top follows so that one point stays fixed.
  const height = a.height * (b.height / a.height) ** t;
  const part = Math.abs(b.height - a.height) < 1e-9 ? t : (height - a.height) / (b.height - a.height);
  return { column: a.column + (b.column - a.column) * t, top: a.top + (b.top - a.top) * part, height };
}

/** Glides to `target`. A new `picture` is a different set of cells: there it starts from `origin` instead. */
function useGlide(picture: Cell[], origin: View, target: View, frame: React.RefObject<HTMLElement | null>): View {
  const [view, setView] = useState(target);
  const now = useRef(target);
  const shown = useRef(picture);
  const { column, top, height } = target;
  useLayoutEffect(() => {
    const from = shown.current === picture ? now.current : origin;
    shown.current = picture;
    const to = { column, top, height };
    const show = (v: View) => {
      now.current = v;
      setView(v);
    };
    const owner = frame.current?.ownerDocument.defaultView ?? window;
    const still = from.column === column && from.top === top && from.height === height;
    if (still || owner.matchMedia("(prefers-reduced-motion: reduce)").matches) return show(to);
    show(from);
    const start = owner.performance.now();
    let handle = owner.requestAnimationFrame(function draw(time) {
      const t = Math.min(1, Math.max(0, (time - start) / DURATION));
      show(t === 1 ? to : between(from, to, 1 - (1 - t) ** 3));
      if (t < 1) handle = owner.requestAnimationFrame(draw);
    });
    return () => owner.cancelAnimationFrame(handle);
    // `origin` belongs to `picture`.
  }, [picture, column, top, height]);
  return view;
}

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

interface ChartProps {
  cells: Cell[];
  /** Position the picture starts from. */
  fen: string;
  /** Number of columns, or 0 to fit the width. */
  depth: number;
  fills: Fill[];
  /** Cell to zoom into while its own picture is loading. */
  zoom: Cell | undefined;
  /** Cell the reader comes from after going back. */
  origin: Cell | undefined;
  current: number | null;
  onCurrent: (index: number | null) => void;
  onOpen: (index: number) => void;
  onBack: () => void;
  /** Plays the moves on the board; null means those already zoomed into. */
  onPlay: (index: number | null) => void;
  /** Describes the current cell; laid over the far side of the picture. */
  card: ReactNode;
}

export function AtlasChart({ cells, fen, depth, fills, zoom, origin, current, onCurrent, onOpen, onBack, onPlay, card }: ChartProps) {
  const { t, percent } = useI18n();
  const games = useGames();
  const id = useId();
  const frame = useRef<HTMLDivElement>(null);
  const size = useSize(frame);
  const view = useGlide(cells, viewOf(origin), viewOf(zoom), frame);
  const columns = depth || Math.min(8, Math.max(4, Math.floor(size.width / 82)));
  const width = size.width / columns;
  const scale = size.height / view.height;

  const at = current === null ? undefined : cells[current];
  const right = at && at.depth - view.column + 1 <= columns / 2;
  const below = at && (Math.max(at.top, view.top) - view.top) * scale < size.height / 2;
  const line = useMemo(() => new Set(current === null ? [] : lineTo(cells, current).map((c) => c.index)), [cells, current]);
  const twin = at?.twin;
  const visible = cells.filter((c) => {
    const column = c.depth - view.column;
    return column > -1 && column < columns && c.height * scale >= THINNEST && c.top + c.height > view.top && c.top < view.top + view.height;
  });

  // The first click already zooms, so the second one of a double click lands on another cell. Browsers disagree
  // whether that still is a double click; here it is one.
  const clicked = useRef({ time: -Infinity, x: 0, y: 0 });
  const click = (e: MouseEvent) => {
    const last = clicked.current;
    clicked.current = { time: e.timeStamp, x: e.clientX, y: e.clientY };
    if (e.timeStamp - last.time < 400 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 6) return onPlay(null);
    const index = under(e);
    if (index !== null) onOpen(index);
  };

  const under = (e: { target: EventTarget }) => {
    const element = (e.target as Element).closest?.("[data-cell]");
    return element ? Number(element.getAttribute("data-cell")) : null;
  };
  const point = (e: PointerEvent) => {
    const index = under(e);
    if (index !== null && index !== current) onCurrent(index);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const drawn = new Set(visible.map((c) => c.index));
    const beside = (offset: number) => {
      const column = visible.filter((c) => c.depth === at?.depth);
      return column[column.findIndex((c) => c.index === at?.index) + offset]?.index;
    };
    const go = (index: number | undefined) => index !== undefined && drawn.has(index) && onCurrent(index);
    const first = visible.find((c) => c.depth === view.column)?.index;
    const keys: Record<string, () => void> = {
      ArrowRight: () => go(at ? at.children[0] : first),
      ArrowLeft: () => (at && at.parent >= 0 && drawn.has(at.parent) ? onCurrent(at.parent) : onCurrent(null)),
      ArrowDown: () => go(at ? beside(1) : first),
      ArrowUp: () => go(at ? beside(-1) : first),
      Enter: () => at && onOpen(at.index),
      " ": () => at && onPlay(at.index),
      Backspace: onBack,
      Escape: onBack,
    };
    const run = keys[e.key];
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    run();
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col px-2.5 pt-1.5 pb-2">
      <div aria-hidden="true" className="flex h-5 shrink-0 overflow-hidden">
        {Array.from({ length: columns }, (_, i) => {
          const { label, white } = moveNumber(fen, Math.round(view.column) + i);
          return (
            <span key={i} className="heading flex min-w-0 shrink-0 items-center gap-1 pl-1.5" style={{ width }}>
              <i className="size-2 shrink-0 rounded-full border border-muted-foreground" style={{ background: white ? "var(--win)" : "var(--loss)" }} />
              {label}
            </span>
          );
        })}
      </div>
      <div
        ref={frame}
        role="tree"
        tabIndex={0}
        aria-label={t("atlas.picture")}
        aria-activedescendant={current === null ? undefined : `${id}-${current}`}
        data-dim={current !== null || undefined}
        className="group relative min-h-0 flex-1 cursor-pointer touch-manipulation overflow-hidden rounded-md outline-none select-none focus-visible:ring-2 focus-visible:ring-ring"
        onPointerMove={point}
        onPointerLeave={() => onCurrent(null)}
        onKeyDown={onKey}
        onClick={click}
      >
        {size.width > 0 &&
          visible.map((c) => (
            <Block
              key={c.index}
              id={`${id}-${c.index}`}
              cell={c}
              fill={fills[c.index] ?? null}
              x={(c.depth - view.column) * width}
              y={(c.top - view.top) * scale}
              width={width}
              height={c.height * scale}
              frame={size.height}
              state={current === c.index ? "current" : line.has(c.index) ? "line" : twin !== undefined && c.twin === twin ? "twin" : "none"}
              label={t("atlas.cell", { move: moveNumber(fen, c.depth).label + c.san, share: percent(c.share, 1), games: games(c.games), name: c.name })}
            />
          ))}
        {at && <div className={cn("pointer-events-none absolute z-2 @3xl:hidden", right ? "right-1.5" : "left-1.5", below ? "bottom-1.5" : "top-1.5")}>{card}</div>}
      </div>
    </div>
  );
}

interface BlockProps {
  id: string;
  cell: Cell;
  fill: Fill;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Height of the whole picture, to keep labels of zoomed cells in sight. */
  frame: number;
  state: "current" | "line" | "twin" | "none";
  label: string;
}

const Block = memo(function Block({ id, cell, fill, x, y, width, height, frame, state, label }: BlockProps) {
  const from = Math.max(0, y);
  const inner = Math.min(frame, y + height) - from;
  const gap = height > 5 ? 1.5 : 0.5;
  const large = Math.min(22, Math.max(12, Math.min(inner / 4, width / 5.2)));
  const stacked = inner >= 48;
  // Whole lines only: what is left below the move and its share, 13 px each.
  const withShare = !cell.label || inner >= large * 1.15 + 46;
  const lines = Math.floor((inner - large * 1.15 - (withShare ? 33 : 16)) / 13);
  return (
    <div
      id={id}
      data-cell={cell.index}
      data-lit={state !== "none" || undefined}
      role="treeitem"
      aria-level={cell.depth + 1}
      aria-selected={state === "current"}
      aria-label={label}
      className={cn(
        "absolute overflow-hidden leading-none transition-[opacity,box-shadow] duration-150 group-data-dim:not-data-lit:opacity-40",
        !fill && "bg-muted text-muted-foreground",
        state === "current" && "z-1 shadow-[inset_0_0_0_2px_var(--foreground)]",
        state === "twin" && "outline-2 -outline-offset-2 outline-foreground outline-dashed",
      )}
      style={{ left: x, top: from, width: width - 1.5, height: Math.max(1, inner - gap), borderRadius: Math.min(5, inner / 3), ...fill }}
    >
      {inner >= 13 && (
        <div className={cn("flex h-full gap-x-1.5 px-1.5", stacked ? "flex-col gap-y-1 py-1.5" : "items-center")}>
          <span className={cn("shrink-0 font-display font-semibold whitespace-nowrap", stacked && "leading-[1.15]")} style={{ fontSize: stacked ? large : 12 }}>
            <San san={cell.san} />
          </span>
          {stacked ? (
            <>
              {cell.label && lines > 0 && (
                <span className={cn("[display:-webkit-box] shrink-0 overflow-hidden text-[11px] leading-[13px] font-medium [-webkit-box-orient:vertical]", lines === 1 ? "break-all" : "break-words hyphens-auto")} style={{ WebkitLineClamp: lines }} lang="en">
                  {cell.label}
                </span>
              )}
              {withShare && <span className="shrink-0 text-[11px] leading-[13px] opacity-85">{share(cell.share)}</span>}
            </>
          ) : (
            width >= 74 && (
              <>
                <span className="min-w-0 flex-1 truncate text-[11px] leading-[13px]">{width >= 120 && cell.label}</span>
                <span className="shrink-0 text-[11px] opacity-85">{share(cell.share)}</span>
              </>
            )
          )}
        </div>
      )}
    </div>
  );
});
