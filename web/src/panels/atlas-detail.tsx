import { CornerUpLeft } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { MoveNode } from "@/lib/game";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/ui/button";
import { MiniBoard } from "@/ui/chessboard";
import { San } from "@/ui/san";
import { type Cell, moveNumber, share } from "./atlas-tree";

export interface Versus {
  first: string;
  second: string;
  /** The picture shows the second database, the first one is only counted. */
  swapped: boolean;
}

export function useGames() {
  const { t } = useI18n();
  return (count: number) => (count === 1 ? t("atlas.oneGame") : t("common.total", { count }));
}

/** White wins, draws and black wins as one bar with percentages. */
export function ResultBar({ results, className }: { results: Cell["results"]; className?: string }) {
  const { t, percent } = useI18n();
  const games = results[0] + results[1] + results[2];
  const parts = [
    { share: percent(results[0], games), fill: "var(--win)", ink: "var(--ink)", name: t("common.white") },
    { share: percent(results[1], games), fill: "var(--draw)", ink: "var(--ink)", name: t("common.draw") },
    { share: percent(results[2], games), fill: "var(--loss)", ink: "var(--paper)", name: t("common.black") },
  ];
  const text = parts.map((p) => `${p.name} ${p.share} %`).join(", ");
  return (
    <div role="img" aria-label={text} title={text} className={cn("flex h-4 overflow-hidden rounded-[3px] border border-border text-[10.5px] leading-[14px] font-medium", className)}>
      {parts.map((p, i) => (
        <span key={p.name} className="overflow-hidden text-center" style={{ flexGrow: results[i], flexBasis: 0, background: p.fill, color: p.ink }}>
          {p.share >= 14 && p.share}
        </span>
      ))}
    </div>
  );
}

/** Numbered moves; the ones before the picture are muted, or left out if `short`. */
function Line({ start, moves, known, short }: Pick<Shown, "start" | "moves" | "known"> & { short?: boolean }) {
  return moves.map((m, i) => {
    if (short && i < known) return i === 0 && "… ";
    const { label, white } = moveNumber(start, i);
    return (
      <Fragment key={i}>
        <span className={cn("whitespace-nowrap", i < known && "font-normal text-muted-foreground")}>
          {(white || i === (short ? known : 0)) && label}
          <San san={m.san} />
        </span>{" "}
      </Fragment>
    );
  });
}

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="min-w-0 truncate text-muted-foreground">{label}</span>
      <span className="shrink-0 font-medium">{children}</span>
    </div>
  );
}

interface Shown {
  start: string;
  /** All moves from `start` to the shown position; the first `known` lead to the picture. */
  moves: MoveNode[];
  known: number;
  cell: Cell | undefined;
  results: Cell["results"];
  name: string;
  eco: string;
  versus: Versus | null;
  flipped: boolean;
}

function Position({ start, moves, flipped }: Shown) {
  const last = moves.at(-1);
  return <MiniBoard fen={last?.fen ?? start} flipped={flipped} lastMove={last?.uci} />;
}

function Numbers({ cell, results, versus, explain }: Shown & { explain?: boolean }) {
  const { t, percent } = useI18n();
  const games = useGames();
  if (!versus || !cell)
    return (
      <>
        <Row label={games(results[0] + results[1] + results[2])}>{cell && share(cell.share)}</Row>
        <ResultBar results={results} />
      </>
    );
  const other = cell.otherShare;
  const [first, second] = versus.swapped ? [other, cell.share] : [cell.share, other];
  const points = first !== null && second !== null ? percent(first, 1) - percent(second, 1) : null;
  const text = points === null ? t("atlas.tooFew") : points === 0 ? t("atlas.same") : t(points > 0 ? "atlas.more" : "atlas.less", { name: versus.first, points: Math.abs(points) });
  return (
    <>
      {[{ name: versus.first, part: first }, { name: versus.second, part: second }].map(({ name, part }) => (
        <div key={name}>
          <Row label={name}>{part === null ? "–" : share(part)}</Row>
          <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-border">
            <div className="h-full bg-foreground" style={{ width: `${(part ?? 0) * 100}%` }} />
          </div>
        </div>
      ))}
      {explain && <p className="text-muted-foreground">{text}</p>}
    </>
  );
}

/** Small windows: a card over the picture, only while something is pointed at. */
export function AtlasCard(shown: Shown) {
  return (
    <div className="flex w-[17.5rem] max-w-[calc(100cqw-32px)] gap-2.5 rounded-lg border border-border bg-card p-2 shadow-[0_8px_24px_#1a020555]">
      <div className="w-[104px] shrink-0">
        <Position {...shown} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="line-clamp-2 leading-[17px] font-semibold">
          <Line {...shown} short />
        </p>
        <p className="mt-0.5 line-clamp-2 text-[12px] leading-[15px] text-muted-foreground">{shown.name}</p>
        <div className="mt-auto grid gap-1 pt-1 text-[12px]">
          <Numbers {...shown} />
        </div>
      </div>
    </div>
  );
}

/** Wide windows: a column beside the picture that keeps the last line pointed at. */
export function AtlasDetail({ replies, onOpen, onPlay, ...shown }: Shown & { replies: Cell[]; onOpen: (index: number) => void; onPlay: () => void }) {
  const { t } = useI18n();
  const { moves, cell, name, eco } = shown;
  return (
    <aside className="hidden w-72 shrink-0 flex-col gap-2.5 overflow-y-auto border-l border-border p-3.5 @3xl:flex">
      <Position {...shown} />
      <p className="mt-1 font-display text-[17px] leading-6 font-semibold">{moves.length ? <Line {...shown} /> : t("atlas.start")}</p>
      {name && (
        <p className="-mt-1.5 text-muted-foreground">
          <span className="mr-1.5 font-mono text-[10.5px]">{eco}</span>
          {name}
        </p>
      )}
      <Numbers {...shown} explain />
      {cell?.twin !== undefined && <p className="text-muted-foreground">{t("atlas.twin")}</p>}
      <Button onClick={onPlay} disabled={!moves.length}>
        <CornerUpLeft />
        {t("atlas.play")}
      </Button>
      {replies.length > 0 && (
        <div>
          <h3 className="heading mt-1.5 mb-1">{t("atlas.replies")}</h3>
          {replies.slice(0, 6).map((r) => (
            <button
              key={r.index}
              type="button"
              onClick={() => onOpen(r.index)}
              className="-mx-1.5 grid w-[calc(100%+12px)] cursor-pointer grid-cols-[4rem_2.5rem_1fr] items-center gap-2 rounded-md px-1.5 py-1 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="font-semibold">
                <San san={r.san} />
              </span>
              <span className="text-right">{share(r.share)}</span>
              <ResultBar results={r.results} />
            </button>
          ))}
        </div>
      )}
    </aside>
  );
}
