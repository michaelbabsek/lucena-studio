import { useState } from "react";
import { cn } from "@/lib/cn";
import { Button } from "@/ui/button";
import { San } from "@/ui/san";
import { type Profile, type Scope, type Side, type Spot, mainLine, moveNumber, scoreOf, showGames, spots } from "./players-data";
import { Openings, openLine } from "./players-openings";
import { GameList, Gain, ResultBar, Section, focus, useFormat } from "./players-parts";

/** Everything about one colour of the opponent: what will probably come, where it goes well and where it does not. */
export function PrepareView({ profile, scope, side, onSide }: { profile: Profile; scope: Scope; side: Side; onSide: (mine: Side) => void }) {
  const { t, percent, total: gamesText } = useFormat();
  const theirs: Side = side === "white" ? "black" : "white";
  const tree = theirs === "white" ? profile.whiteOpenings : profile.blackOpenings;
  const [first, setFirst] = useState<string>();
  const start = tree.find((l) => l.uci === first) ?? tree[0];
  const line = start ? mainLine(start) : [];
  const total = profile[theirs].games;
  const last = line.at(-1);
  const name = line.findLast((l) => l.name)?.name;
  const recent = profile.form.filter((g) => g.white === (theirs === "white")).slice(0, 8);
  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="font-semibold">{t("players.youPlay")}</span>
        <div className="flex gap-1">
          {(["white", "black"] as Side[]).map((s) => (
            <Button key={s} aria-pressed={s === side} onClick={() => onSide(s)}>
              {t(`common.${s}`)}
            </Button>
          ))}
        </div>
        <span className="text-muted-foreground">{t("players.prepareHint", { name: profile.name, side: t(`common.${theirs}`), games: gamesText(total) })}</span>
      </div>

      {start && last && (
        <Section title={t("players.likely")} className="mb-7">
          <div className="mb-3 flex flex-wrap gap-1.5">
            {tree.slice(0, 6).map((l) => (
              <button key={l.uci} type="button" aria-pressed={l === start} onClick={() => setFirst(l.uci)} className={cn("cursor-pointer rounded-md border border-border px-2 py-0.5 hover:bg-muted aria-pressed:border-primary aria-pressed:bg-selected", focus)}>
                <span className="font-semibold">
                  1.
                  <San san={l.san} />
                </span>{" "}
                <span className="text-muted-foreground">{percent(l.games / total)}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg bg-muted px-3.5 py-3">
            <div className="min-w-0 flex-1 basis-64">
              {name && <p className="mb-0.5 font-display text-base font-semibold">{name}</p>}
              <p className="text-sm leading-6">
                {line.map((l, i) => (
                  <span key={i} className={cn("mr-1.5 inline-block", (i % 2 === 0) === (theirs === "white") ? "font-semibold" : "text-muted-foreground")} title={i ? t("players.stepTitle", { count: l.games, total: line[i - 1]?.games ?? 0 }) : undefined}>
                    {i % 2 === 0 && `${i / 2 + 1}.`}
                    <San san={l.san} />
                  </span>
                ))}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">{t("players.likelyHint", { count: last.games, total: start.games, score: percent(scoreOf(last)) })}</p>
            </div>
            <div className="flex gap-1.5">
              <Button variant="default" onClick={() => openLine(line.map((l) => l.san), side)}>
                {t("players.openLine")}
              </Button>
              <Button onClick={() => showGames(scope, { color: theirs, fen: last.fen })}>{t("common.games")}</Button>
            </div>
          </div>
        </Section>
      )}

      <div className="mb-7 grid gap-x-10 gap-y-7 @3xl:grid-cols-2">
        <Section title={t("players.weak")} hint={t("players.spotHint")}>
          <Spots list={spots(tree, theirs, -1)} empty={t("players.noWeak")} side={side} />
        </Section>
        <Section title={t("players.strong")} hint={t("players.spotHint")}>
          <Spots list={spots(tree, theirs, 1)} empty={t("players.noStrong")} side={side} />
        </Section>
      </div>

      <div className="grid gap-x-10 gap-y-7 @3xl:grid-cols-2">
        <Section title={t(`players.openings.${theirs}`)} hint={gamesText(total)}>
          <Openings tree={tree} side={theirs} scope={scope} />
        </Section>
        <Section title={t("players.recent", { side: t(`common.${theirs}`) })}>
          {recent.length ? <GameList source={scope.source} games={recent} side={false} /> : <p className="text-muted-foreground">{t("players.noRecent")}</p>}
        </Section>
      </div>
    </div>
  );
}

function Spots({ list, empty, side }: { list: Spot[]; empty: string; side: Side }) {
  const { t, num, percent } = useFormat();
  if (!list.length) return <p className="text-muted-foreground">{empty}</p>;
  return (
    <ul>
      {list.map(({ line, sans, name }) => (
        <li key={line.fen}>
          <button type="button" title={t("players.toBoard", { move: `${moveNumber(sans.length)}${line.san}` })} onClick={() => openLine(sans, side)} className={cn("-mx-1 grid w-[calc(100%+8px)] cursor-pointer grid-cols-[minmax(0,1fr)_24px_38px_28px] @md:grid-cols-[minmax(0,1fr)_30px_56px_38px_28px] items-center gap-x-2.5 rounded-sm px-1 py-1.5 text-right hover:bg-muted", focus)}>
            <span className="min-w-0 text-left">
              <span className="block truncate">{name}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {sans.map((san, i) => (
                  <span key={i} className="mr-1">
                    {i % 2 === 0 && `${i / 2 + 1}.`}
                    <San san={san} />
                  </span>
                ))}
              </span>
            </span>
            <span>{num(line.games)}</span>
            <ResultBar tally={line} className="hidden @md:flex" />
            <span>{percent(scoreOf(line))}</span>
            <Gain tally={line} />
          </button>
        </li>
      ))}
    </ul>
  );
}
