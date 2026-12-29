import { backend } from "@/lib/backend";
import { cn } from "@/lib/cn";
import type { Collection } from "@/lib/api";
import { useRemote, useSources } from "@/lib/data";
import { useI18n } from "@/lib/i18n";
import { type Member, ONLINE } from "@/lib/people";
import { state } from "@/lib/state";
import type { Tally } from "./player-api";

export const focus = "outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** "1 game", "1,284 games" */
export function useGames() {
  const { t } = useI18n();
  return (n: number) => (n === 1 ? t("players.oneGame") : t("common.total", { count: n }));
}

/** Where a name comes from, in words: the database, or the service of a fetched account. */
export function useSourceName(): (member: Pick<Member, "source" | "collection">) => string {
  const { t } = useI18n();
  const sources = useSources().data;
  const revision = state.use((s) => s.revision);
  const some = sources?.some((s) => s.id === ONLINE);
  const accounts = useRemote(some ? `accounts ${revision}` : null, async (signal) => {
    const response = await backend(`/collections?source=${ONLINE}`, { signal });
    return response.ok ? ((await response.json()) as Collection[]) : [];
  }).data;
  return ({ source, collection }) => {
    if (source === "mine") return t("players.mine");
    // Accounts are kept as "Lichess: name".
    if (source === ONLINE) return accounts?.find((c) => c.id === collection)?.name.split(":")[0] ?? "Online";
    return sources?.find((s) => s.id === source)?.name ?? source;
  };
}

const RESULTS = [
  ["win", "text-good", "bg-good"],
  ["draw", "text-muted-foreground", "bg-(--result-draw)"],
  ["loss", "text-destructive", "bg-destructive"],
] as const;

/** Won, drawn and lost games as numbers over a thin bar. */
export function Results({ tally }: { tally: Tally }) {
  const { t, num } = useI18n();
  const words = RESULTS.map(([r]) => t(`players.count.${r}`, { count: tally[r] })).join(", ");
  return (
    <span role="img" aria-label={words} title={words} className="grid gap-0.5 whitespace-nowrap">
      <span className="leading-4">
        {RESULTS.map(([r, text], i) => (
          <span key={r}>
            {i > 0 && <span className="text-muted-foreground"> / </span>}
            <span className={text}>{num(tally[r])}</span>
          </span>
        ))}
      </span>
      <span className="flex h-0.75 overflow-hidden rounded-full bg-muted">
        {RESULTS.map(([r, , fill]) => tally[r] > 0 && <span key={r} className={cn("min-w-0.5", fill)} style={{ flex: tally[r] }} />)}
      </span>
    </span>
  );
}
