import { cn } from "@/lib/cn";
import { San } from "@/ui/san";
import { RatingChart } from "./players-chart";
import { type Profile, type Scope, type Tally, leading, meetings, pointsOf, scoreOf, useGames } from "./players-data";
import { openLine } from "./players-openings";
import { GameList, ResultBar, Section, focus, useFormat } from "./players-parts";

export function CompareView({ a, b, scope, months }: { a: Profile; b: Profile; scope: Scope; months: number }) {
  const { t, num, percent, span } = useFormat();
  const { data: games } = useGames(scope.source, a.name, { opponent: b.name, from: scope.from });
  const count = (o: string) => games?.filter((g) => g.outcome === o).length ?? 0;
  const direct = { win: count("win"), draw: count("draw"), loss: count("loss") };
  const shared = a.ratings.filter((r) => b.ratings.some((x) => x.speed === r.speed));
  const speed = leading(shared.length ? shared : a.ratings);
  const period = (p: Profile) => span(p.from ?? p.first, p.last) + (p.from ? ` (${t("players.upToLast", { count: months })})` : "");
  const lineOf = (p: Profile) => p.ratings.find((r) => r.speed === speed);
  const share = (x: Tally, n: number) => {
    const finished = x.win + x.draw + x.loss;
    return finished ? n / finished : null;
  };
  const kind = speed ? t(`players.${speed}`) : "";
  type Row = [label: string, of: (p: Profile) => number | null, show: (n: number | null) => string, neutral?: true];
  const plain = (n: number | null) => (n === null ? "–" : String(n));
  const rows: Row[] = [
    [t("players.lastEloOf", { kind }), (p) => lineOf(p)?.points.at(-1)?.elo ?? null, plain],
    [t("players.peakEloOf", { kind }), (p) => lineOf(p)?.peak.elo ?? null, plain],
    [t("common.games"), (p) => p.total.games, (n) => num(n ?? 0), true],
    [t("players.performanceLabel"), (p) => (p.total.rated >= 5 ? p.total.performance : null), plain],
    [t("players.scoreWhite"), (p) => scoreOf(p.white), percent],
    [t("players.scoreBlack"), (p) => scoreOf(p.black), percent],
    [t("players.versusStronger"), (p) => scoreOf(p.stronger), percent],
    [t("players.versusWeaker"), (p) => scoreOf(p.weaker), percent],
    [t("players.drawRate"), (p) => share(p.total, p.total.draw), percent, true],
    [t("players.averageLength"), (p) => p.averageMoves, (n) => (n === null ? "–" : num(n)), true],
  ];
  const charts = [a, b].flatMap((p) => {
    const line = lineOf(p);
    return line ? [{ key: p.name, label: p.name, points: line.points }] : [];
  });
  return (
    <div className="grid gap-7">
      <div>
        <div className="grid grid-cols-2 gap-x-6 gap-y-3 @md:grid-cols-[1fr_auto_1fr] @md:items-center">
          <Name profile={a} detail={period(a)} className="text-right" />
          <div className="order-last col-span-2 text-center @md:order-none @md:col-span-1">
            <div className="font-display text-[26px] leading-8 font-bold whitespace-nowrap proportional-nums">{games?.length ? `${pointsOf(direct.win, direct.draw)} : ${pointsOf(direct.loss, direct.draw)}` : "– : –"}</div>
            <div className="text-xs text-muted-foreground">{games?.length === 1 ? t("players.directOne") : t("players.direct", { count: games?.length ?? 0 })}</div>
          </div>
          <Name profile={b} detail={period(b)} />
        </div>
        {!!games?.length && <ResultBar tally={direct} className="mx-auto mt-3 max-w-sm" />}
      </div>

      <div className="grid gap-x-10 gap-y-7 @3xl:grid-cols-2">
        <Section title={t("players.sideBySide")}>
          <table className="w-full table-fixed border-collapse">
            <tbody>
              {rows.map(([label, of, show, neutral]) => {
                const [x, y] = [of(a), of(b)];
                const lead = neutral || x === null || y === null || show(x) === show(y) ? 0 : Math.sign(x - y);
                return (
                  <tr key={label} className="border-b border-border last:border-0">
                    <td className={cn("w-1/4 py-1 text-right", lead > 0 && "font-bold")}>{show(x)}</td>
                    <th scope="row" className="px-2 py-1 text-center font-normal text-muted-foreground">
                      {label}
                    </th>
                    <td className={cn("w-1/4 py-1", lead < 0 && "font-bold")}>{show(y)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Section>

        <Section title={t("players.rating")} hint={kind}>
          {charts.length ? (
            <>
              <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1">
                {charts.map((c, i) => (
                  <span key={c.key} className="flex items-center gap-1.5">
                    <span className={cn("h-0.5 w-3 rounded-full", i === 0 && c.key === a.name ? "bg-primary" : "bg-muted-foreground")} />
                    {c.label}
                  </span>
                ))}
              </div>
              <RatingChart series={charts} active={a.name} />
            </>
          ) : (
            <p className="text-muted-foreground">{t("players.noRating")}</p>
          )}
        </Section>

        <Meeting white={a} black={b} />
        <Meeting white={b} black={a} />
      </div>

      <Section title={t("players.common")}>
        {games?.length ? (
          <>
            <p className="mb-1 text-xs text-muted-foreground">{t("players.commonHint", { name: a.name })}</p>
            <GameList source={scope.source} games={games} opponent={false} />
          </>
        ) : (
          <p className="text-muted-foreground">{t("players.noCommon")}</p>
        )}
      </Section>
    </div>
  );
}

function Name({ profile, detail, className }: { profile: Profile; detail: string; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <h2 className="font-display text-lg leading-6 font-bold tracking-tight break-words @lg:text-[22px] @lg:leading-7">{profile.name}</h2>
      <p className="text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}

/** Which openings a game between the two would probably reach. */
function Meeting({ white, black }: { white: Profile; black: Profile }) {
  const { t, percent, total } = useFormat();
  const list = meetings(white.whiteOpenings, black.blackOpenings);
  const max = list[0]?.share ?? 1;
  return (
    <Section title={t("players.meeting", { name: white.name })} hint={t("players.meetingHint")}>
      {list.length ? (
        <ul>
          {list.map((m) => (
            <li key={m.sans.join(" ")}>
              <button
                type="button"
                title={t("players.meetingTitle", { white: white.name, whiteScore: percent(scoreOf(m.white)), whiteGames: total(m.white.games), black: black.name, blackScore: percent(scoreOf(m.black)), blackGames: total(m.black.games) })}
                onClick={() => openLine(m.sans, "white")}
                className={cn("-mx-1 grid w-[calc(100%+8px)] cursor-pointer grid-cols-[minmax(0,1fr)_64px_38px] items-center gap-x-3 rounded-sm px-1 py-1 text-right hover:bg-muted", focus)}
              >
                <span className="flex min-w-0 flex-col text-left @lg:flex-row @lg:gap-2">
                  <span className="shrink-0 font-semibold">
                    {m.sans.map((san, i) => (
                      <span key={i} className="mr-1">
                        {i % 2 === 0 && `${i / 2 + 1}.`}
                        <San san={san} />
                      </span>
                    ))}
                  </span>
                  <span className="truncate text-muted-foreground">{m.name}</span>
                </span>
                <span className="h-2 rounded-r-[4px] bg-primary" style={{ width: `${(m.share / max) * 100}%` }} />
                <span>{percent(m.share)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">{t("players.noMeeting")}</p>
      )}
    </Section>
  );
}
