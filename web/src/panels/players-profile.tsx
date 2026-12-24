import { type ReactNode, useState } from "react";
import { cn } from "@/lib/cn";
import type { Filter } from "@/lib/api";
import { FormStrip, LengthChart, RatingChart } from "./players-chart";
import { type Profile, type Scope, type Side, type Speed, type Tally, type Versus, leading, scoreOf, showGames, useGames } from "./players-data";
import { Openings } from "./players-openings";
import { DataTable, GameList, Gain, Legend, ResultBar, ResultButtons, Section, focus, useFormat } from "./players-parts";

const VERSUS: Versus[] = ["stronger", "equal", "weaker"];

export function ProfileView({ profile, scope, onOpponent }: { profile: Profile; scope: Scope; onOpponent: (name: string) => void }) {
  const { t, num, percent, date, counts, result, total, opponents } = useFormat();
  const [chosen, setChosen] = useState<Speed>();
  const speed = profile.ratings.find((r) => r.speed === chosen)?.speed ?? leading(profile.ratings);
  const show = (filter: Filter) => showGames(scope, filter);
  return (
    <div className="grid gap-x-10 gap-y-7 @3xl:grid-cols-2">
      <div className="grid content-start gap-7">
        <Section title={t("players.results")} hint={<Legend />}>
          <div className="grid grid-cols-[auto_1fr_auto_auto] items-center gap-x-3 gap-y-1.5">
            {(["white", "black"] as Side[]).map((side) => (
              <SideRow key={side} side={side} tally={profile[side]} show={show} />
            ))}
          </div>
        </Section>
        <Section title={t("players.byStrength")} hint={t("players.byStrengthHint")}>
          {VERSUS.map((v) => (
            <VersusRow key={v} versus={v} tally={profile[v]} scope={scope} />
          ))}
        </Section>
      </div>

      <Section
        title={t("players.rating")}
        table={
          profile.ratings.length > 0 && (
            <DataTable
              head={[t("players.date"), t("players.kind"), "Elo", t("common.games")]}
              rows={profile.ratings.flatMap((r) => r.points.map((p) => ({ ...p, speed: r.speed }))).sort((a, b) => b.date.localeCompare(a.date)).map((p) => [date(p.date), t(`players.${p.speed}`), String(p.elo), num(p.games)])}
            />
          )
        }
      >
        {profile.ratings.length > 0 ? (
          <>
            <div className="mb-3 flex flex-wrap gap-1.5">
              {profile.ratings.map((r) => (
                <button key={r.speed} type="button" aria-pressed={r.speed === speed} onClick={() => setChosen(r.speed)} className={cn("flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-2 py-0.5 text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:text-foreground", focus)}>
                  <span className={cn("h-0.5 w-3 rounded-full", r.speed === speed ? "bg-primary" : "bg-muted-foreground")} />
                  {t(`players.${r.speed}`)} <strong>{r.points.at(-1)?.elo}</strong>
                </button>
              ))}
            </div>
            <RatingChart series={profile.ratings.map((r) => ({ key: r.speed, label: t(`players.${r.speed}`), points: r.points }))} active={speed} onDay={(day) => show({ from: day, to: day })} />
          </>
        ) : (
          <p className="text-muted-foreground">{t("players.noRating")}</p>
        )}
      </Section>

      <Section
        className="@3xl:col-span-2"
        title={t("players.form")}
        hint={profile.form.length > 1 && t("players.formHint", { count: profile.form.length })}
        table={<DataTable head={[t("players.date"), t("players.opponent"), "Elo", t("players.result")]} rows={profile.form.map((g) => [date(g.date), g.opponent, g.opponentElo ?? "–", result(g.outcome)])} />}
      >
        <FormStrip source={scope.source} games={profile.form} />
      </Section>

      {(["white", "black"] as Side[]).map((side) => (
        <Section key={side} title={t(`players.openings.${side}`)} hint={total(profile[side].games)}>
          <Openings tree={side === "white" ? profile.whiteOpenings : profile.blackOpenings} side={side} scope={scope} />
        </Section>
      ))}

      <Section title={t("players.opponents")} hint={opponents(profile.opponentCount)}>
        <ul>
          {profile.opponents.map((o) => (
            <li key={o.name}>
              <button type="button" title={t("players.compareWith", { name: o.name })} onClick={() => onOpponent(o.name)} className={cn("grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_34px_72px_38px] items-center gap-x-2 rounded-sm px-1 py-1 text-right hover:bg-muted", focus)}>
                <span className="truncate text-left">
                  {o.name} <span className="text-muted-foreground">{o.elo ?? ""}</span>
                </span>
                <span>{num(o.games)}</span>
                <ResultBar tally={o} />
                <span>{percent(scoreOf(o))}</span>
              </button>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        title={t("players.length")}
        hint={profile.averageMoves !== null && t("players.lengthHint", { moves: num(Math.round(profile.averageMoves)) })}
        table={<DataTable head={[t("players.movesHead"), t("common.games"), t("players.result"), t("players.score")]} rows={profile.lengths.map((l) => [l.to ? `${l.from}–${l.to}` : `> ${l.from - 1}`, num(l.games), counts(l), percent(scoreOf(l))])} />}
      >
        <LengthChart lengths={profile.lengths} onPick={(l) => show({ minMoves: l.from, ...(l.to ? { maxMoves: l.to } : {}) })} />
      </Section>
    </div>
  );
}

function SideRow({ side, tally, show }: { side: Side; tally: Tally; show: (filter: Filter) => void }) {
  const { t, percent, total } = useFormat();
  return (
    <>
      <button type="button" onClick={() => show({ color: side })} title={t("players.showThese", { what: total(tally.games) })} className={cn("cursor-pointer rounded-sm text-left hover:underline", focus)}>
        {t(`common.${side}`)} <span className="text-muted-foreground">{tally.games}</span>
      </button>
      <ResultButtons tally={tally} onPick={(r) => show({ color: side, result: r === "draw" ? "1/2-1/2" : r })} />
      <strong className="text-right">{percent(scoreOf(tally))}</strong>
      <Gain tally={tally} className="w-7 text-right" />
    </>
  );
}

function VersusRow({ versus, tally, scope }: { versus: Versus; tally: Tally; scope: Scope }) {
  const { t, num, percent } = useFormat();
  const [open, setOpen] = useState(false);
  const { data } = useGames(scope.source, scope.name, open ? { versus, from: scope.from } : null);
  return (
    <div>
      <button type="button" aria-expanded={open} disabled={!tally.games} onClick={() => setOpen(!open)} className={cn("-mx-1 grid w-[calc(100%+8px)] cursor-pointer grid-cols-[minmax(0,1fr)_30px_44px_38px_28px] items-center gap-x-2 @md:grid-cols-[minmax(0,1fr)_34px_30%_38px_28px] @md:gap-x-3 rounded-sm px-1 py-1 text-right hover:bg-muted disabled:cursor-default disabled:opacity-50", focus)}>
        <span className="truncate text-left">{t(`players.${versus}`)}</span>
        <span>{num(tally.games)}</span>
        <ResultBar tally={tally} />
        <span>{percent(scoreOf(tally))}</span>
        <Gain tally={tally} />
      </button>
      {open && data && (
        <div className="mb-2 max-h-56 overflow-auto border-b border-border">
          <GameList source={scope.source} games={data} />
        </div>
      )}
    </div>
  );
}

export function Figure({ label, value, detail }: { label: string; value: ReactNode; detail?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-display text-xl leading-6 font-semibold proportional-nums">{value}</div>
      {detail && <div className="text-xs text-muted-foreground">{detail}</div>}
    </div>
  );
}

export function Head({ profile, months }: { profile: Profile; months: number }) {
  const { t, num, percent, date, gain, span, opponents } = useFormat();
  const speed = leading(profile.ratings);
  const line = profile.ratings.find((r) => r.speed === speed);
  const kind = speed && profile.ratings.length > 1 ? `${t(`players.${speed}`)}, ` : "";
  const { total } = profile;
  return (
    <div className="mb-7 flex flex-wrap items-end gap-x-10 gap-y-4">
      <div className="min-w-0 flex-1 basis-56">
        <h2 className="font-display text-[26px] leading-8 font-bold tracking-tight break-words">{profile.name}</h2>
        <p className="text-muted-foreground">
          {span(profile.from ?? profile.first, profile.last)}
          {profile.from && ` (${t("players.upToLast", { count: months })})`}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-3 @md:grid-cols-4 @2xl:flex @2xl:gap-x-8">
        <Figure label={t("common.games")} value={num(total.games)} detail={opponents(profile.opponentCount)} />
        {line && <Figure label={t("players.lastElo")} value={line.points.at(-1)?.elo} detail={`${kind}${date(line.points.at(-1)?.date ?? "")}`} />}
        {line && <Figure label={t("players.peakElo")} value={line.peak.elo} detail={`${kind}${date(line.peak.date)}`} />}
        <Figure
          label={t("players.score")}
          value={percent(scoreOf(total))}
          detail={total.rated >= 5 && total.gain !== null && total.performance !== null && <span title={t("players.performanceTitle")}>{t("players.performance", { elo: String(total.performance), gain: gain(total.gain) })}</span>}
        />
      </div>
    </div>
  );
}
