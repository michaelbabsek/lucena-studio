import { useEffect, useRef } from "react";
import { type Filter, type GameTally, api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useRemote } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { type Query, useRevision } from "./games-rows";
import { OUTCOMES, type Outcome } from "./games-view";

const ORDER: Outcome[] = ["win", "draw", "loss"];
const RESULTS: Record<Outcome, string> = { win: "win", draw: "1/2-1/2", loss: "loss" };

/**
 * Wins, draws and losses among the games of a list, without its condition on the result: only then one can switch from
 * the won games to the lost ones. `listed` is the record of the list itself, which is the same without such a condition.
 */
export function useRecord(query: Query, listed: { tally?: GameTally; shown?: string }): GameTally | undefined {
  const { result, ...filter } = query.filter;
  const revision = useRevision(query);
  const key = JSON.stringify([query.who ?? query.source, filter, revision]);
  const asked = useRemote(result ? key : null, async (signal) => ({ key, tally: (await api.games({ ...query, filter, limit: 1, offset: 0 }, signal)).tally }));
  const fresh = result ? (asked.data?.key === key ? asked.data.tally : undefined) : listed.shown === JSON.stringify(query) ? listed.tally : undefined;
  // Until the answer is there the numbers of before stay, so that the bar does not blink.
  const last = useRef<GameTally>(undefined);
  useEffect(() => {
    if (fresh) last.current = fresh;
  }, [fresh]);
  return fresh ?? last.current;
}

interface Props {
  tally: GameTally | undefined;
  filter: Filter;
  onFilter: (filter: Filter) => void;
  className?: string;
}

/** The record as a bar. A click on a part shows only these games, another one all of them again. */
export function GamesRecord({ tally, filter, onFilter, className }: Props) {
  const { t, num, compact } = useI18n();
  if (!tally || !(tally.win + tally.draw + tally.loss)) return null;
  const chosen = ORDER.some((o) => RESULTS[o] === filter.result);
  return (
    <div role="group" aria-label={t("games.result")} className={cn("flex h-5.5 min-w-0 gap-px", className)}>
      {ORDER.map((outcome) => {
        const count = tally[outcome];
        const value = RESULTS[outcome];
        const pressed = filter.result === value;
        const { letter, label, look } = OUTCOMES[outcome];
        const title = `${t(label)}: ${num(count)}`;
        return (
          <button
            key={outcome}
            type="button"
            aria-pressed={pressed}
            aria-label={title}
            title={title}
            disabled={!count && !pressed}
            style={{ flexGrow: Math.max(count, 0.001) }}
            className={cn(
              "flex shrink-0 cursor-pointer items-center justify-center gap-1 px-1.5 text-[11px] leading-none font-semibold whitespace-nowrap outline-none first:rounded-l-md last:rounded-r-md focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
              look,
              chosen && !pressed && "opacity-45 hover:opacity-100 focus-visible:opacity-100",
              pressed && "z-10 ring-2 ring-foreground",
            )}
            onClick={() => onFilter({ ...filter, result: pressed ? undefined : value })}
          >
            {count < 10_000 ? num(count) : compact(count)}
            <span aria-hidden="true">{letter}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The record of the list `query`, whose rows are `listed`. Only for a player the user has opened. */
export function PlayerRecord({ query, listed, ...props }: Omit<Props, "tally"> & { query: Query; listed: { tally?: GameTally; shown?: string } }) {
  return <GamesRecord tally={useRecord(query, listed)} {...props} />;
}
