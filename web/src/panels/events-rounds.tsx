import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { openGame } from "@/lib/actions";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/ui/button";
import type { OpeningStat, Pairing } from "./events-data";
import { dateRange, scoreOf } from "./events-logic";
import { PlayerName, type ViewProps, shownResult, useGames, useRoundName } from "./events-parts";

interface RoundsProps extends ViewProps {
  selected: number;
  onSelect: (round: number) => void;
  onExport: (ids: number[], name: string) => void;
}

export function EventRounds({ source, detail, width, selected, onSelect, onExport }: RoundsProps) {
  const { t, language, date } = useI18n();
  const roundName = useRoundName();
  const games = useGames();
  const strip = useRef<HTMLDivElement>(null);
  const at = Math.min(selected, detail.rounds.length - 1);
  const round = detail.rounds[at];
  const numbered = detail.rounds.every((r) => r.number !== null);
  useEffect(() => {
    const chosen = strip.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (strip.current && chosen) strip.current.scrollLeft = chosen.offsetLeft - strip.current.clientWidth / 2 + chosen.clientWidth / 2;
  }, [at]);
  if (!round) return null;
  const several = round.from !== round.to || detail.rounds.some((r) => r.from !== round.from);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1.5">
        <Button variant="ghost" size="icon" className="size-6" aria-label={t("events.previousRound")} disabled={at === 0} onClick={() => onSelect(at - 1)}>
          <ChevronLeft />
        </Button>
        <div ref={strip} className="relative flex min-w-0 flex-1 gap-1 overflow-x-auto p-0.5 [scrollbar-width:none]">
          {detail.rounds.map((r, i) => (
            <Button key={r.name} variant="ghost" size="small" className={cn("min-w-6 px-1.5", r.extra && "italic")} aria-pressed={i === at} aria-label={roundName(r)} title={roundName(r)} onClick={() => onSelect(i)}>
              {numbered ? r.number : roundName(r)}
            </Button>
          ))}
        </div>
        <Button variant="ghost" size="icon" className="size-6" aria-label={t("events.nextRound")} disabled={at === detail.rounds.length - 1} onClick={() => onSelect(at + 1)}>
          <ChevronRight />
        </Button>
      </div>
      <div className="flex shrink-0 items-center gap-2 px-3 pt-2.5 pb-1.5">
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-display text-[16px] leading-5 font-bold tracking-tight">{roundName(round)}</h3>
          <p className="text-muted-foreground">
            {/* Many broadcasts date every game to the start of the event; a date for each round would then be wrong. */}
            {several && `${dateRange(round.from, round.to, { language, date }, true)} · `}
            {round.boards > round.games.length ? t("events.boards", { games: round.games.length, boards: round.boards }) : games(round.games.length)}
          </p>
        </div>
        <Button
          size={width < 420 ? "icon" : "default"}
          aria-label={t("events.exportRound")}
          title={t("events.exportRound")}
          onClick={() => onExport(round.games.map((g) => g.id), `${detail.summary.name} ${roundName(round)}`)}
        >
          <Download />
          {width >= 420 && "PGN"}
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto border-t border-border/60">
        {round.games.map((game) => (
          <PairingRow key={game.id} {...{ source, detail, width, game }} />
        ))}
      </div>
    </div>
  );
}

function PairingRow({ source, detail, width, game }: ViewProps & { game: Pairing }) {
  const { t } = useI18n();
  const [white, black] = [detail.standings[game.white], detail.standings[game.black]];
  const title = `${white?.name} – ${black?.name}, ${shownResult(game.result)}`;
  const won = (side: boolean) => scoreOf(game.result, side) === "1" && "font-bold";
  const common = "w-full cursor-pointer border-b border-border/60 px-3 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
  if (width < 520)
    return (
      <button type="button" title={title} onClick={() => void openGame(source, game.id)} className={cn(common, "grid grid-cols-[minmax(0,1fr)_auto_18px] gap-x-2 py-1.5")}>
        {[true, false].map((side) => {
          const player = side ? white : black;
          return (
            <span key={String(side)} className="contents">
              <PlayerName player={player} plain={width < 330} className={cn(won(side))} />
              <span className="text-right text-muted-foreground">{player?.elo}</span>
              <span className="text-right font-bold">{scoreOf(game.result, side)}</span>
            </span>
          );
        })}
      </button>
    );
  return (
    <button
      type="button"
      title={title}
      onClick={() => void openGame(source, game.id)}
      className={cn(common, "grid min-h-[31px] items-center gap-x-3", width >= 640 ? "grid-cols-[24px_minmax(0,1fr)_40px_44px_40px_minmax(0,1fr)_40px_70px]" : "grid-cols-[24px_minmax(0,1fr)_40px_44px_40px_minmax(0,1fr)]")}
    >
      <span className="text-right text-muted-foreground">{game.board}</span>
      <PlayerName player={white} className={cn(won(true))} />
      <span className="text-right text-muted-foreground">{white?.elo}</span>
      <span className="text-center font-semibold">{shownResult(game.result)}</span>
      <span className="text-muted-foreground">{black?.elo}</span>
      <PlayerName player={black} className={cn(won(false))} />
      {width >= 640 && (
        <>
          <span className="text-muted-foreground">{game.eco}</span>
          <span className="text-right text-muted-foreground">{game.plies <= 2 ? t("events.oneMove") : t("events.moves", { count: Math.ceil(game.plies / 2) })}</span>
        </>
      )}
    </button>
  );
}

const total = (o: OpeningStat) => o.white + o.draws + o.black;

export function EventOpenings({ detail, width }: ViewProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  if (!detail.openings.length) return <p className="p-6 text-center text-muted-foreground">{t("events.noOpenings")}</p>;
  const most = Math.max(...detail.openings.map(total));
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      {detail.openings.map((o) => {
        const expanded = open === o.name;
        return (
          <div key={o.name} className="border-b border-border/60">
            <button
              type="button"
              aria-expanded={expanded}
              title={t("events.showVariations", { name: o.name })}
              onClick={() => setOpen(expanded ? null : o.name)}
              className={cn("w-full cursor-pointer text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", expanded && "bg-selected")}
            >
              <OpeningRow opening={o} width={width} most={most} strong>
                <ChevronRight aria-hidden="true" className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-90")} />
              </OpeningRow>
            </button>
            {expanded && (
              <div className="bg-muted/60 py-1">
                {o.variations.map((v) => (
                  <OpeningRow key={v.name} opening={{ ...v, name: v.name || t("events.mainLines") }} width={width} most={most}>
                    <span className="w-3.5 shrink-0" />
                  </OpeningRow>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** The bar is as long as the opening is popular and split into results. */
function OpeningRow({ opening: o, width, most, strong, children }: { opening: OpeningStat; width: number; most: number; strong?: boolean; children: ReactNode }) {
  const { t, num, percent } = useI18n();
  const all = total(o);
  const share = t("events.share", { white: percent(o.white, all), draws: percent(o.draws, all), black: percent(o.black, all) });
  return (
    <span className={cn("grid items-center gap-x-3 px-2.5 py-1", width < 480 ? "grid-cols-[minmax(0,1fr)_auto] gap-y-1" : "grid-cols-[minmax(0,420px)_40px_minmax(120px,480px)]")}>
      <span className="flex min-w-0 items-center gap-2">
        {children}
        <span className={cn("truncate", strong && "font-semibold")}>{o.name}</span>
        {width >= 330 && <span className="text-[12px] text-muted-foreground">{o.eco}</span>}
      </span>
      <span className="text-right">{num(all)}</span>
      <span title={share} aria-label={share} role="img" className={cn("flex h-3", width < 480 && "col-span-2 ml-[22px] h-2")}>
        <span className="flex overflow-hidden rounded-[3px] border border-border" style={{ width: `${Math.max(3, (all / most) * 100)}%` }}>
          <span style={{ flexGrow: o.white, background: "var(--win)" }} />
          <span style={{ flexGrow: o.draws, background: "var(--draw)" }} />
          <span style={{ flexGrow: o.black, background: "var(--loss)" }} />
        </span>
      </span>
    </span>
  );
}
