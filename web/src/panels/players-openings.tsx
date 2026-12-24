import { ChevronRight, SquareArrowOutUpRight } from "lucide-react";
import { useState } from "react";
import { openPgn } from "@/lib/actions";
import { cn } from "@/lib/cn";
import { San } from "@/ui/san";
import { type Line, type Scope, type Side, moveNumber, movetext, scoreOf, shortName, showGames } from "./players-data";
import { Gain, ResultBar, focus, useFormat } from "./players-parts";

const FIRST = 5;

/** Puts a line on the active board, with the last move played. */
export const openLine = (sans: string[], side: Side) => openPgn(`${movetext(sans)} *`, { ply: sans.length, flipped: side === "black" });

const columns = "grid grid-cols-[minmax(0,1fr)_32px_40px_32px] items-center gap-x-2 @sm:grid-cols-[minmax(0,1fr)_32px_42px_60px_32px] @lg:grid-cols-[minmax(0,1fr)_40px_50px_84px_46px_32px]";

/** Repertoire as a tree: the player's own moves are bold, the opponents' moves are not. */
export function Openings({ tree, side, scope }: { tree: Line[]; side: Side; scope: Scope }) {
  const { t } = useFormat();
  if (!tree.length) return <p className="text-muted-foreground">{t("players.noGamesSide", { side: t(`common.${side}`) })}</p>;
  return (
    <div className="@container">
      <div className={cn(columns, "heading border-b border-border pb-1 text-right")}>
        <span className="text-left">{t("players.move")}</span>
        <span>{t("players.n")}</span>
        <span title={t("players.shareTitle")}>{t("players.share")}</span>
        <span className="hidden text-left @sm:block">{t("players.result")}</span>
        <span className="hidden @lg:block">{t("players.score")}</span>
        <span title={t("players.gainHint")}>{t("players.gain")}</span>
      </div>
      <Level lines={tree} sans={[]} above={null} total={tree.reduce((n, l) => n + l.games, 0)} side={side} scope={scope} />
    </div>
  );
}

function Level({ lines, total, ...rest }: { lines: Line[]; sans: string[]; above: string | null; total: number; side: Side; scope: Scope }) {
  const { t } = useFormat();
  const [all, setAll] = useState(false);
  const shown = all ? lines : lines.slice(0, FIRST);
  return (
    <ul>
      {shown.map((line, i) => (
        <Row key={line.uci} line={line} total={total} start={rest.sans.length === 0 && (i === 0 || line.games > total * 0.2)} {...rest} />
      ))}
      {shown.length < lines.length && (
        <li style={{ paddingLeft: rest.sans.length * 14 + 20 }}>
          <button type="button" onClick={() => setAll(true)} className={cn("cursor-pointer rounded-sm py-1 text-muted-foreground hover:text-foreground hover:underline", focus)}>
            {t("players.more", { count: lines.length - shown.length })}
          </button>
        </li>
      )}
    </ul>
  );
}

function Row({ line, sans, above, total, side, scope, start }: { line: Line; sans: string[]; above: string | null; total: number; side: Side; scope: Scope; start: boolean }) {
  const { t, num, percent } = useFormat();
  const [open, setOpen] = useState(start);
  const path = [...sans, line.san];
  const own = path.length % 2 === (side === "white" ? 1 : 0);
  const name = shortName(line.name, above);
  const move = `${moveNumber(path.length)}${line.san}`;
  return (
    <li>
      <div className={cn(columns, "group rounded-sm text-right hover:bg-muted")}>
        <span className="relative flex min-w-0 items-center text-left" style={{ paddingLeft: sans.length * 14 }}>
          <button
            type="button"
            aria-expanded={open}
            aria-label={t(open ? "players.collapse" : "players.expand", { move })}
            disabled={!line.children.length}
            onClick={() => setOpen(!open)}
            className={cn("grid size-5 shrink-0 cursor-pointer place-items-center rounded-sm text-muted-foreground hover:text-foreground disabled:invisible", focus)}
          >
            <ChevronRight className={cn("size-3.5 transition-transform duration-150", open && "rotate-90")} />
          </button>
          <button type="button" title={t("players.showThese", { what: `${move}${name ? ` (${name})` : ""}` })} onClick={() => showGames(scope, { color: side, fen: line.fen })} className={cn("flex min-w-0 flex-1 cursor-pointer items-baseline gap-1.5 rounded-sm py-1 text-left", focus)}>
            <span className={cn("shrink-0", own ? "font-semibold" : "text-muted-foreground")}>
              {moveNumber(path.length)}
              <San san={line.san} />
            </span>
            {name && <span className="truncate text-muted-foreground">{name}</span>}
          </button>
          <button type="button" aria-label={t("players.toBoard", { move })} title={t("players.toBoard", { move })} onClick={() => openLine(path, side)} className={cn("absolute right-0 grid size-5 cursor-pointer place-items-center rounded-sm bg-muted text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100", focus)}>
            <SquareArrowOutUpRight className="size-3" />
          </button>
        </span>
        <span>{num(line.games)}</span>
        <span className="text-muted-foreground">{percent(Math.min(1, line.games / total))}</span>
        <ResultBar tally={line} className="hidden @sm:flex" />
        <span className="hidden @lg:block">{percent(scoreOf(line))}</span>
        <Gain tally={line} />
      </div>
      {open && line.children.length > 0 && <Level lines={line.children} sans={path} above={line.name ?? above} total={line.games} side={side} scope={scope} />}
    </li>
  );
}
