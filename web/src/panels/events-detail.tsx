import { ArrowLeft, Check, Download, List, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { download, fail } from "@/lib/actions";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { changes, useRemote } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { state } from "@/lib/state";
import { Button } from "@/ui/button";
import { Select } from "@/ui/field";
import { openPanel } from "@/workspace/dock";
import { EventCrosstable, EventDuels } from "./events-cross";
import { type EventDetail as Detail, loadEvent } from "./events-data";
import { columns, dateRange, fileName } from "./events-logic";
import { useGames, useWidth } from "./events-parts";
import { EventOpenings, EventRounds } from "./events-rounds";
import { EventStandings } from "./events-standings";
import { Message } from "./shared";

type Tab = "cross" | "duels" | "table" | "rounds" | "openings";

interface Props {
  source: string;
  event: string;
  tab: string;
  onTab: (tab: string) => void;
  onOpen: (key: string) => void;
  onBack: () => void;
}

export function EventDetail({ source, event, tab, onTab, onOpen, onBack }: Props) {
  const { t, language, date } = useI18n();
  const games = useGames();
  const [ref, width] = useWidth();
  const revision = state.use((s) => s.revision);
  const { data: loaded, error, reload } = useRemote(`event ${source} ${event} ${changes(source) ? revision : ""}`, (signal) => loadEvent(source, event, signal));
  // While the next tournament loads, `loaded` is still the previous one.
  const detail = loaded?.summary.key === event ? loaded : undefined;
  const [round, setRound] = useState({ event: "", index: 0 });

  const back = (
    <Button variant="ghost" size="small" className="-ml-1.5 min-w-0 shrink" onClick={onBack}>
      <ArrowLeft />
      <span className="truncate">{t("events.back")}</span>
    </Button>
  );
  if (!detail)
    return (
      <div ref={ref} className="flex min-h-0 flex-1 flex-col">
        <div className="px-3 pt-2">{back}</div>
        {error ? <Message action={{ label: t("common.retry"), run: reload }}>{t("common.failed", { reason: error.message })}</Message> : <Message>{t("common.loading")}</Message>}
      </div>
    );

  const { summary } = detail;
  const tabs: Tab[] = [];
  if (summary.kind === "roundRobin") tabs.push("cross");
  if (summary.kind === "knockout" || summary.kind === "match") tabs.push("duels");
  tabs.push("table", "rounds", "openings");
  const usual = tabs[0] === "cross" && width < 420 ? "table" : tabs[0];
  const shown = tabs.find((x) => x === tab) ?? usual;
  const narrow = width < 420;

  const exportGames = async (ids: number[], name: string) => {
    try {
      download(fileName(name), await api.exportGames({ source, ids }));
    } catch (e) {
      fail(e);
    }
  };
  const showGames = () => {
    state.set({ selection: { source, filter: detail.filter } });
    openPanel("games");
  };
  const facts = [
    dateRange(summary.from, summary.to, { language, date }),
    summary.games > 1 && t(`events.kind.${summary.kind}`),
    games(summary.games),
    summary.players === 1 ? t("events.players.one") : t("events.players", { count: summary.players }),
    summary.averageElo !== null && t("events.average", { elo: String(summary.averageElo) }),
    !narrow && detail.timeControl && detail.timeControl.length < 24 && detail.timeControl,
  ].filter(Boolean);
  const view = { source, detail, width };

  return (
    <div ref={ref} className="flex min-h-0 flex-1 flex-col">
      <header className="grid shrink-0 grid-cols-[minmax(0,1fr)] gap-1 px-3 pt-2 pb-2.5">
        <div className="flex items-center gap-1.5">
          {back}
          <span className="flex-1" />
          <Button size={narrow ? "icon" : "default"} variant={narrow ? "ghost" : "outline"} aria-label={t("events.gamesList")} title={t("events.gamesList")} onClick={showGames}>
            <List />
            {!narrow && t("events.gamesList")}
          </Button>
          <Button
            size={narrow ? "icon" : "default"}
            variant={narrow ? "ghost" : "outline"}
            aria-label={t("events.export")}
            title={t("events.export")}
            onClick={() => void exportGames(detail.rounds.flatMap((r) => r.games.map((g) => g.id)), summary.name)}
          >
            <Download />
            {!narrow && t("events.export")}
          </Button>
        </div>
        <h2 className={cn("font-display leading-tight font-extrabold tracking-tight text-balance", narrow ? "text-[17px]" : "text-[22px]")}>{summary.name}</h2>
        <p className="text-muted-foreground">{facts.map((f) => String(f).replaceAll(" ", "\u00a0")).join(" · ")}</p>
        {detail.siblings.length > 0 && (
          <Select className="mt-1 max-w-full min-w-0 justify-self-start" aria-label={t("events.siblings")} value={event} onChange={(e) => onOpen(e.target.value)}>
            {detail.siblings.map((s) => (
              <option key={s.key} value={s.key}>
                {`${s.name} (${s.games})`}
              </option>
            ))}
          </Select>
        )}
      </header>
      {width < 330 ? (
        <div className="shrink-0 border-b border-border px-3 pb-2">
          <Select className="w-full font-semibold" aria-label={t("events.tabs")} value={shown} onChange={(e) => onTab(e.target.value)}>
            {tabs.map((id) => (
              <option key={id} value={id}>
                {t(`events.tab.${id}`)}
              </option>
            ))}
          </Select>
        </div>
      ) : (
      <div role="tablist" aria-label={t("events.tabs")} className="flex shrink-0 gap-x-4 overflow-x-auto border-b border-border px-3 [scrollbar-width:none]">
        {tabs.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={shown === id}
            onClick={() => onTab(id)}
            className={cn(
              "shrink-0 cursor-pointer border-b-2 pt-1 pb-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              shown === id ? "border-primary font-semibold" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(`events.tab.${id}`)}
          </button>
        ))}
      </div>
      )}
      {(shown === "table" || shown === "cross") && summary.games > 1 && <Note detail={detail} source={source} clamp={narrow} key={`note ${event}`} />}
      {shown === "cross" && <EventCrosstable {...view} />}
      {shown === "duels" && <EventDuels {...view} />}
      {shown === "table" && <EventStandings key={event} {...view} />}
      {shown === "rounds" && (
        <EventRounds {...view} selected={round.event === event ? round.index : 0} onSelect={(index) => setRound({ event, index })} onExport={(ids, name) => void exportGames(ids, name)} />
      )}
      {shown === "openings" && <EventOpenings {...view} />}
    </div>
  );
}

/** Says what the table is worth: which games are missing and what does not count. */
function Note({ detail, source, clamp }: { detail: Detail; source: string; clamp: boolean }) {
  const { t } = useI18n();
  const games = useGames();
  const [open, setOpen] = useState(false);
  const { summary, standings, expectedRounds: rounds, missingGames: missing } = detail;
  const extra = detail.rounds.filter((r) => r.extra).reduce((n, r) => n + r.games.length, 0);
  const league = ["roundRobin", "swiss", "excerpt"].includes(summary.kind);
  const parts: string[] = [];
  if (summary.kind === "team") parts.push(t("events.teamNote"));
  else if (summary.kind === "knockout") parts.push(t("events.knockoutNote"));
  else if (summary.kind === "arena") parts.push(t("events.arenaNote"));
  else if (summary.kind === "match") parts.push(t("events.matchNote", { games: games(summary.games) }));
  else if (summary.complete) parts.push(t(summary.kind === "swiss" ? "events.afterRound" : "events.complete", { rounds }));
  else if (summary.kind === "roundRobin") parts.push(missing > 0 ? t("events.missing", { missing }) : t("events.hiddenPlayers", { rounds }));
  else parts.push(t("events.excerptNote", { full: standings.filter((s) => s.missing === 0).length, players: standings.length, rounds }));
  const unknown = league && !summary.complete ? columns(detail.rounds, rounds).filter((c) => !c.round).map((c) => c.label) : [];
  if (unknown.length > 0) parts.push(t("events.unknownRounds", { rounds: unknown.join(", ") }));
  else if (source === "broadcasts" && !summary.complete && (league || summary.kind === "team")) parts.push(t("events.why"));
  if (extra > 0 && summary.kind !== "arena") parts.push(t("events.extraNote", { count: extra }));
  const text = parts.join(" ");
  const Icon = summary.complete ? Check : TriangleAlert;
  return (
    <button
      type="button"
      title={text}
      aria-expanded={clamp ? open : undefined}
      onClick={() => setOpen(!open)}
      className={cn("flex shrink-0 items-start gap-2 border-b border-border bg-muted px-3 py-1.5 text-left text-[12px] leading-4 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", clamp ? "cursor-pointer" : "cursor-default")}
    >
      {league && <Icon aria-hidden="true" className={cn("mt-px size-3.5 shrink-0", summary.complete && "text-good")} />}
      <span className={cn(clamp && !open && "line-clamp-2")}>{text}</span>
    </button>
  );
}
