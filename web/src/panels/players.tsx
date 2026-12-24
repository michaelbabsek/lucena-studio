import { cn } from "@/lib/cn";
import { useSources } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { openDialog } from "@/lib/state";
import { Button } from "@/ui/button";
import { Select } from "@/ui/field";
import { CompareView } from "./players-compare";
import { type Scope, type Side, usePlayers, useProfile } from "./players-data";
import { PrepareView } from "./players-prepare";
import { Head, ProfileView } from "./players-profile";
import { PlayerSearch } from "./players-search";
import { Message, Panel, Toolbar } from "./shared";
import type { PanelProps } from "./types";

const TABS = ["profile", "prepare", "compare"] as const;
const PERIODS = [0, 36, 12, 3];

/**
 * Remembers in `params`: `source`, and in `options`: `player`, `tab`, `rival` (compare with), `side` (your colour when
 * preparing) and `months` (0 for everything). Other windows can open a player with these.
 */
export default function PlayersPanel({ params, update }: PanelProps) {
  const { t } = useI18n();
  const options = params.options ?? {};
  const text = (key: string) => (typeof options[key] === "string" && options[key] ? options[key] : undefined);
  const set = (change: Record<string, string | number>) => update({ options: { ...options, ...change } });

  const sources = useSources();
  const known = sources.data && ["mine", ...sources.data.map((s) => s.id)];
  const wanted = params.source ?? "broadcasts";
  const source = known && (known.includes(wanted) ? wanted : (known[1] ?? "mine"));

  // Without a choice the window starts with a strong player who has many games, so that there is something to see.
  const chosen = text("player");
  const strong = usePlayers(chosen ? undefined : source, "", { minElo: 2700, limit: 1 });
  const nobodyStrong = strong.data?.length === 0;
  const frequent = usePlayers(!chosen && nobodyStrong ? source : undefined, "", { limit: 1 });
  const name = chosen ?? strong.data?.[0]?.name ?? frequent.data?.[0]?.name;

  const months = Number(options.months ?? 0);
  const tab = TABS.find((x) => x === options.tab) ?? "profile";
  const rival = text("rival");
  const profile = useProfile(source, name, months);
  const other = useProfile(source, tab === "compare" ? rival : undefined, months);
  const data = profile.data;
  const side: Side = options.side === "black" ? "black" : "white";
  const scope: Scope | undefined = source && data ? { source, name: data.name, from: data.from ?? undefined } : undefined;
  const error = sources.error ?? strong.error ?? profile.error;
  const empty = !chosen && nobodyStrong && frequent.data?.length === 0;

  const change = (next: string) => update({ source: next, options: { ...options, player: "", rival: "" } });

  return (
    <Panel>
      <Toolbar className="relative z-20">
        <Select aria-label={t("players.source")} value={source ?? ""} onChange={(e) => change(e.target.value)} className="max-w-36">
          <option value="mine">{t("players.mine")}</option>
          {sources.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <PlayerSearch source={source} value={name ?? ""} label={t("players.search")} onPick={(player) => set({ player })} className="flex-1 basis-36 @lg:max-w-72" />
        <Select className={cn(!months && "hidden @md:block")} aria-label={t("players.period")} value={months} onChange={(e) => set({ months: Number(e.target.value) })}>
          {PERIODS.map((m) => (
            <option key={m} value={m}>
              {m ? t("players.months", { count: m }) : t("players.allTime")}
            </option>
          ))}
        </Select>
        <div role="group" aria-label={t("players.view")} className="flex gap-1 @lg:ml-auto">
          {TABS.map((x) => (
            <Button key={x} variant={x === tab ? "outline" : "ghost"} aria-pressed={x === tab} onClick={() => set({ tab: x })}>
              {t(`players.tab.${x}`)}
            </Button>
          ))}
        </div>
      </Toolbar>

      {error ? (
        <Message action={{ label: t("common.retry"), run: () => (sources.error ? sources : strong.error ? strong : profile).reload() }}>{error.message === "not found" ? t("players.gone", { name: name ?? "" }) : t("common.failed", { reason: error.message })}</Message>
      ) : empty ? (
        <Message action={{ label: t("players.import"), run: () => openDialog({ type: "import" }) }}>{t("players.empty")}</Message>
      ) : !data || !scope ? (
        <Message>{t("common.loading")}</Message>
      ) : (
        <div className={cn("min-h-0 flex-1 overflow-auto px-4 py-4 transition-opacity @3xl:px-6 @3xl:py-5", profile.loading && "opacity-60")}>
          {tab === "compare" ? (
            <>
              <div className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="font-semibold">{t("players.compareWithLabel", { name: data.name })}</span>
                <PlayerSearch source={source} value={rival ?? ""} label={t("players.searchRival")} onPick={(next) => set({ rival: next })} className="w-56" />
                {rival && (
                  <Button variant="ghost" onClick={() => set({ player: rival, rival: data.name })}>
                    {t("players.swap")}
                  </Button>
                )}
              </div>
              {other.data && rival ? (
                <CompareView a={data} b={other.data} scope={scope} />
              ) : other.error ? (
                <p className="text-muted-foreground">{t("players.gone", { name: rival ?? "" })}</p>
              ) : (
                !rival && (
                  <div>
                    <p className="mb-3 text-muted-foreground">{t("players.chooseRival")}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {data.opponents.map((o) => (
                        <Button key={o.name} onClick={() => set({ rival: o.name })}>
                          {o.name} <span className="text-muted-foreground">{o.games}</span>
                        </Button>
                      ))}
                    </div>
                  </div>
                )
              )}
            </>
          ) : (
            <>
              <Head profile={data} />
              {tab === "profile" ? (
                <ProfileView key={data.name} profile={data} scope={scope} onOpponent={(next) => set({ tab: "compare", rival: next })} />
              ) : (
                <PrepareView key={`${data.name} ${side}`} profile={data} scope={scope} side={side} onSide={(next) => set({ side: next })} />
              )}
            </>
          )}
        </div>
      )}
    </Panel>
  );
}
