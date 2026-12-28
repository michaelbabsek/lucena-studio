import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronRight, UserRound } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/ui/button";
import type { Standing } from "./events-data";
import { type Seat, columns, points, seats } from "./events-logic";
import { PlayerName, ResultTile, TileLegend, type ViewProps, useRoundName } from "./events-parts";
import { PlayerLink } from "./player-link";
import { lookUp } from "./player-lookup";

export const openProfile = (source: string, player: string) => void lookUp(player, source);

export function Performance({ player }: { player: Standing }) {
  const { t } = useI18n();
  if (player.performance === null) return <span className="text-muted-foreground">–</span>;
  const gain = player.elo === null ? 0 : player.performance - player.elo;
  return (
    <span className="whitespace-nowrap">
      {player.performance}
      <span title={t("events.against")} className={cn("ml-1 inline-block w-9 text-right text-[11px]", gain > 0 ? "text-good" : "text-muted-foreground")}>
        {gain > 0 ? "+" : gain < 0 ? "−" : "±"}
        {Math.abs(gain)}
      </span>
    </span>
  );
}

export function EventStandings({ source, detail, width }: ViewProps) {
  const { t, num } = useI18n();
  const { summary, standings } = detail;
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  const perPlayer = useMemo(() => seats(standings.length, detail.rounds), [standings, detail.rounds]);
  const cols = useMemo(() => columns(detail.rounds, detail.expectedRounds), [detail]);

  const tiles = cols.length > 1 && cols.length <= 24 && !["match", "knockout", "arena"].includes(summary.kind) && width >= 470 + cols.length * 23;
  const elo = width >= 330;
  const performance = width >= 430;
  const tiebreak = width >= 500 && standings.some((s) => s.tiebreak !== null);
  const ranked = standings.some((s) => s.rank !== null);
  const template = [
    ranked ? "24px" : "14px",
    "minmax(0,340px)",
    elo && "40px",
    tiles && `${cols.length * 23 - 3}px`,
    "56px",
    tiebreak && "52px",
    performance && "76px",
    width >= 330 && "28px",
    // Keeps the columns together in wide windows.
    "1fr",
  ]
    .filter(Boolean)
    .join(" ");

  const list = useVirtualizer({
    count: standings.length,
    getScrollElement: () => box.current,
    estimateSize: () => 31,
    getItemKey: (i) => i,
    overscan: 10,
  });
  const grid = { gridTemplateColumns: template };
  const roundRobin = summary.kind === "roundRobin";

  return (
    <div ref={box} className="min-h-0 flex-1 overflow-auto">
      <div style={grid} className="sticky top-0 z-10 grid items-end gap-x-2 border-b border-border bg-card px-2.5 py-1.5">
        <span className="heading text-right" title={ranked ? t("events.rank") : undefined}>
          {ranked && "#"}
        </span>
        <span className="heading">{t("events.player")}</span>
        {elo && <span className="heading text-right">Elo</span>}
        {tiles && (
          <span className="flex gap-[3px]">
            {cols.map((c) => (
              <span key={c.label} className="heading w-5 text-center tracking-normal">
                {c.label}
              </span>
            ))}
          </span>
        )}
        <span className="heading text-right">{t("events.points")}</span>
        {tiebreak && (
          <span className="heading text-right" title={t(roundRobin ? "events.sonnebornHint" : "events.buchholzHint")}>
            {roundRobin ? t("events.sonneborn") : "BH"}
          </span>
        )}
        {performance && (
          <span className="heading text-right" title={t("events.performanceHint")}>
            {t("events.performance")}
          </span>
        )}
        {width >= 330 && <span />}
      </div>
      <div className="relative" style={{ height: list.getTotalSize() }}>
        {list.getVirtualItems().map((item) => {
          const player = standings[item.index];
          if (!player) return null;
          const games = perPlayer[item.index] ?? [];
          const expanded = open === item.index;
          return (
            <div key={item.key} data-index={item.index} ref={list.measureElement} className="absolute inset-x-0 top-0 border-b border-border/60" style={{ transform: `translateY(${item.start}px)` }}>
              {/* The whole row reacts to the mouse; the name is the button for the keyboard. */}
              <div style={grid} className={cn("grid min-h-[30px] cursor-pointer items-center gap-x-2 px-2.5 hover:bg-muted", expanded && "bg-selected")} onClick={() => setOpen(expanded ? null : item.index)}>
                <span className="text-right text-muted-foreground">
                  {ranked ? player.rank : <ChevronRight aria-hidden="true" className={cn("size-3.5 transition-transform", expanded && "rotate-90")} />}
                </span>
                <button type="button" aria-expanded={expanded} aria-label={t("events.showGames", { name: player.name })} title={player.name} className="flex min-w-0 cursor-pointer rounded-sm text-left font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <PlayerName player={player} plain={width < 330} />
                </button>
                {elo && <span className="text-right text-muted-foreground">{player.elo ?? "–"}</span>}
                {tiles && (
                  <span className="flex gap-[3px]">
                    {cols.map((c) => {
                      const seat = c.round && games.find((g) => g.round === c.round);
                      return seat ? (
                        <ResultTile key={c.label} source={source} seat={seat} detail={detail} />
                      ) : (
                        <span key={c.label} title={t("events.unknownRound", { round: c.label })} className="grid size-5 place-items-center text-muted-foreground/60">
                          ·
                        </span>
                      );
                    })}
                  </span>
                )}
                <span className="text-right whitespace-nowrap">
                  <b>{points(player.points)}</b>
                  <span className="text-muted-foreground"> / {player.games}</span>
                </span>
                {tiebreak && <span className="text-right text-muted-foreground">{player.tiebreak == null ? "–" : num(player.tiebreak)}</span>}
                {performance && (
                  <span className="text-right">
                    <Performance player={player} />
                  </span>
                )}
                {width >= 330 && <ProfileButton source={source} player={player} />}
              </div>
              {expanded && <PlayerGames {...{ source, detail, games, player, width }} />}
            </div>
          );
        })}
      </div>
      {tiles && (
        <div className="flex justify-end px-2.5 py-2">
          <TileLegend />
        </div>
      )}
    </div>
  );
}

function ProfileButton({ source, player }: { source: string; player: Standing }) {
  const { t } = useI18n();
  const label = t("events.profile", { name: player.name });
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-6"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        openProfile(source, player.name);
      }}
    >
      <UserRound />
    </Button>
  );
}

function PlayerGames({ source, detail, games, player, width }: ViewProps & { games: Seat[]; player: Standing }) {
  const { t } = useI18n();
  const roundName = useRoundName();
  return (
    <div className="grid grid-cols-[minmax(0,460px)] gap-0.5 bg-muted/60 py-1.5 pr-2.5 pl-4">
      {width < 430 && (
        <div className="flex items-center gap-2 pb-1 text-muted-foreground">
          {width < 330 && <span>{player.elo}</span>}
          <span className="flex-1">
            {player.performance !== null && (
              <>
                {t("events.performance")} <Performance player={player} />
              </>
            )}
          </span>
          {width < 330 && <ProfileButton source={source} player={player} />}
        </div>
      )}
      {games.map((seat) => {
        const opponent = detail.standings[seat.opponent];
        return (
          <div key={seat.game.id} className="flex items-center gap-2">
            <ResultTile source={source} seat={seat} detail={detail} />
            <span title={roundName(seat.round)} className={cn("shrink-0 truncate text-[12px] text-muted-foreground", width < 330 ? "w-5" : "w-28")}>
              {width < 330 ? (seat.round.extra ? t("events.extraShort") : seat.round.number) : roundName(seat.round)}
            </span>
            <span className="flex min-w-0 flex-1">
              {opponent && (
                <PlayerLink name={opponent.name} source={source}>
                  <PlayerName player={opponent} plain={width < 330} />
                </PlayerLink>
              )}
            </span>
            <span className="text-muted-foreground">{opponent?.elo}</span>
          </div>
        );
      })}
    </div>
  );
}
