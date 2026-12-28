import { useMemo } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import type { Standing } from "./events-data";
import { type Seat, crossCells, points, stages } from "./events-logic";
import { PlayerName, ResultTile, TileLegend, type ViewProps } from "./events-parts";
import { Performance, openProfile } from "./events-standings";

const line = "border-b border-border/60";

/** Everybody against everybody; one table for each separate round robin. Narrow windows show the points first. */
export function EventCrosstable({ source, detail, width }: ViewProps) {
  const { t, num } = useI18n();
  const { standings, groups } = detail;
  const cells = useMemo(() => crossCells(standings, detail.rounds), [standings, detail.rounds]);
  return (
    <div className="grid min-h-0 flex-1 content-start gap-5 overflow-auto pb-3">
      {Array.from({ length: groups }, (_, group) => {
        const members = standings.map((player, index) => ({ player, index })).filter(({ player }) => player.group === group);
        const most = Math.max(1, ...members.flatMap((a) => members.map((b) => cells.get(`${a.index} ${b.index}`)?.length ?? 0)));
        const early = width < 760;
        const ranked = members.some(({ player }) => player.rank !== null);
        return (
          <table key={group} className="w-max min-w-full border-separate border-spacing-0">
            {groups > 1 && <caption className="heading px-2.5 pt-2 pb-1 text-left">{t("events.group", { number: group + 1 })}</caption>}
            <thead>
              <tr>
                <th scope="col" className={cn("heading sticky left-0 z-10 bg-card py-1.5 pr-2 pl-2.5 text-left", line)}>
                  {t("events.player")}
                </th>
                {width >= 420 && <th scope="col" className={cn("heading px-2 text-right", line)}>Elo</th>}
                {early && <th scope="col" className={cn("heading px-2 text-right", line)}>{t("events.points")}</th>}
                {members.map(({ player }, i) => (
                  <th key={player.name} scope="col" title={player.name} className={cn("heading px-0.5 text-center", line)}>
                    {i + 1}
                  </th>
                ))}
                {!early && <th scope="col" className={cn("heading px-2 text-right", line)}>{t("events.points")}</th>}
                {ranked && <th scope="col" title={t("events.sonnebornHint")} className={cn("heading px-2 text-right", line)}>{t("events.sonneborn")}</th>}
                <th scope="col" title={t("events.performanceHint")} className={cn("heading pr-3 pl-2 text-right", line)}>{t("events.performance")}</th>
                <th aria-hidden="true" className={cn("w-full", line)} />
              </tr>
            </thead>
            <tbody>
              {members.map(({ player, index }, row) => (
                <tr key={player.name} className="group">
                  <th scope="row" className={cn("sticky left-0 z-10 bg-card py-1 pr-2 pl-2.5 text-left font-semibold group-hover:bg-muted", line)}>
                    <button
                      type="button"
                      title={t("events.profile", { name: player.name })}
                      onClick={() => openProfile(source, player.name)}
                      className={cn("flex cursor-pointer gap-2 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring", width < 420 ? "max-w-32" : "max-w-60")}
                    >
                      <span className="w-4 shrink-0 text-right font-normal text-muted-foreground">{row + 1}</span>
                      <PlayerName player={player} />
                    </button>
                  </th>
                  {width >= 420 && <td className={cn("px-2 text-right text-muted-foreground group-hover:bg-muted", line)}>{player.elo ?? "–"}</td>}
                  {early && <PointsCell player={player} />}
                  {members.map((other) => (
                    <td key={other.player.name} className={cn("px-0.5 py-1 group-hover:bg-muted", line)}>
                      {other.index === index ? (
                        <span aria-hidden="true" className="mx-auto block h-6 rounded-[4px] bg-border/60" style={{ width: most * 26 - 2 }} />
                      ) : (
                        <Meetings seats={cells.get(`${index} ${other.index}`)} most={most} source={source} detail={detail} />
                      )}
                    </td>
                  ))}
                  {!early && <PointsCell player={player} />}
                  {ranked && <td className={cn("px-2 text-right text-muted-foreground group-hover:bg-muted", line)}>{player.tiebreak == null ? "–" : num(player.tiebreak)}</td>}
                  <td className={cn("pr-3 pl-2 text-right group-hover:bg-muted", line)}>
                    <Performance player={player} />
                  </td>
                  <td aria-hidden="true" className={cn("group-hover:bg-muted", line)} />
                </tr>
              ))}
            </tbody>
          </table>
        );
      })}
      <div className="sticky left-0 w-fit px-2.5">
        <TileLegend />
      </div>
    </div>
  );
}

function PointsCell({ player }: { player: Standing }) {
  return (
    <td className={cn("px-2 text-right whitespace-nowrap group-hover:bg-muted", line)}>
      <b className="text-[14px]">{points(player.points)}</b>
      <span className="text-muted-foreground"> / {player.games}</span>
    </td>
  );
}

function Meetings({ seats = [], most, source, detail }: { seats?: Seat[]; most: number } & Omit<ViewProps, "width">) {
  const { t } = useI18n();
  return (
    <span className="mx-auto flex gap-0.5" style={{ width: most * 26 - 2 }}>
      {seats.map((seat) => (
        <ResultTile key={seat.game.id} source={source} seat={seat} detail={detail} large />
      ))}
      {Array.from({ length: most - seats.length }, (_, i) => (
        <span key={i} title={t("events.missingGame")} className="grid size-6 place-items-center rounded-[4px] border border-dashed border-border text-muted-foreground/70">
          ·
        </span>
      ))}
    </span>
  );
}

/** Knockouts and matches: the score of each pair with all its games. */
export function EventDuels({ source, detail, width }: ViewProps) {
  const { t } = useI18n();
  const list = useMemo(() => stages(detail.rounds), [detail.rounds]);
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,960px)] content-start gap-4 overflow-auto px-3 py-3">
      {list.map((stage) => (
        <section key={stage.name}>
          <h3 className="heading mb-1.5">{stage.name || t("events.match")}</h3>
          <div className="grid gap-x-6" style={{ gridTemplateColumns: `repeat(${width >= 760 && stage.duels.length > 1 ? 2 : 1}, minmax(0, 1fr))` }}>
            {stage.duels.map((duel) => (
              <div key={duel.players.join(" ")} className="border-t border-border/60 py-2">
                {duel.players.map((player, side) => (
                  <div key={player} className="flex items-center gap-2 leading-6">
                    <button
                      type="button"
                      title={t("events.profile", { name: detail.standings[player]?.name ?? "" })}
                      onClick={() => openProfile(source, detail.standings[player]?.name ?? "")}
                      className={cn("flex min-w-0 flex-1 cursor-pointer rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring", side === 0 && duel.score[0] !== duel.score[1] && "font-bold")}
                    >
                      <PlayerName player={detail.standings[player]} />
                    </button>
                    {width >= 330 && <span className="text-muted-foreground">{detail.standings[player]?.elo}</span>}
                    <span className={cn("w-8 text-right font-display text-[16px]", side === 0 && duel.score[0] !== duel.score[1] ? "font-extrabold" : "font-semibold text-muted-foreground")}>
                      {points(duel.score[side as 0 | 1])}
                    </span>
                  </div>
                ))}
                <div className="mt-1 flex flex-wrap gap-[3px]">
                  {duel.games.map((seat) => (
                    <ResultTile key={seat.game.id} source={source} seat={seat} detail={detail} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
      <TileLegend />
    </div>
  );
}
