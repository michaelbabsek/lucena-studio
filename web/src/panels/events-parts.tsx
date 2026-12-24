import { useEffect, useRef, useState } from "react";
import { openGame } from "@/lib/actions";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import type { EventDetail, Player, Round } from "./events-data";
import type { Seat } from "./events-logic";

export interface ViewProps {
  source: string;
  detail: EventDetail;
  width: number;
}

/** Width of an element, for layouts that need another row height or more columns. */
export function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export function useRoundName() {
  const { t } = useI18n();
  return (round: Round) => (round.number === null ? round.name || t("events.match") : t("events.round", { number: round.number }));
}

export function useGames() {
  const { t } = useI18n();
  return (count: number) => (count === 1 ? t("events.oneGame") : t("common.total", { count }));
}

export const shownResult = (result: string) => (result === "1/2-1/2" ? "½–½" : result.replace("-", "–"));

export function PlayerName({ player, className, plain }: { player: Player | undefined; className?: string; plain?: boolean }) {
  if (!player) return null;
  return (
    <span className={cn("truncate", className)}>
      {player.title && !plain && <span className="mr-1 text-[11px] font-semibold text-muted-foreground">{player.title}</span>}
      {player.name}
    </span>
  );
}

/** One result from a player's view. The tile has the colour of the pieces, the digit is the score. */
export function ResultTile({ source, seat, detail, large }: { source: string; seat: Seat; detail: EventDetail; large?: boolean }) {
  const { t } = useI18n();
  const roundName = useRoundName();
  const [white, black] = [detail.standings[seat.game.white]?.name ?? "", detail.standings[seat.game.black]?.name ?? ""];
  const title = t("events.gameTitle", { white, black, result: shownResult(seat.game.result), round: roundName(seat.round) });
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={(e) => {
        e.stopPropagation();
        void openGame(source, seat.game.id);
      }}
      className={cn(
        "grid shrink-0 cursor-pointer place-items-center rounded-[4px] border text-[11px] leading-none outline-none hover:ring-2 hover:ring-ring focus-visible:ring-2 focus-visible:ring-ring",
        large ? "size-6 text-[12px]" : "size-5",
        seat.score === "1" ? "font-bold" : "font-medium",
        seat.white ? "border-[#c9b6ab] bg-[#fffdf8] text-[#2a0a0e]" : "border-[#8a5a60] bg-[#2a0a0e] text-[#f3ecdf]",
      )}
    >
      {seat.score}
    </button>
  );
}

export function TileLegend() {
  const { t } = useI18n();
  return (
    <span className="flex items-center gap-3 text-muted-foreground">
      <span className="flex items-center gap-1.5">
        <span aria-hidden="true" className="size-3 rounded-[3px] border border-[#c9b6ab] bg-[#fffdf8]" />
        {t("events.white")}
      </span>
      <span className="flex items-center gap-1.5">
        <span aria-hidden="true" className="size-3 rounded-[3px] border border-[#8a5a60] bg-[#2a0a0e]" />
        {t("events.black")}
      </span>
    </span>
  );
}
