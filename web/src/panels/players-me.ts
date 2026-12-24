// The user as a player: which of his names have games in his own folders.
import { api } from "@/lib/api";
import { useRemote } from "@/lib/data";
import { asPlayer, useMe } from "@/lib/me";
import { state } from "@/lib/state";

/** The names that have games, the most frequent one first. */
export async function ownNames(names: readonly string[], signal?: AbortSignal): Promise<string[]> {
  const counted = await Promise.all(
    names.map(async (name) => {
      const query = { source: "mine", filter: { player: asPlayer([name]) }, sort: "date", descending: true, limit: 1, offset: 0 } as const;
      return { name, games: (await api.games(query, signal)).total };
    }),
  );
  return counted.filter((n) => n.games > 0).sort((a, b) => b.games - a.games).map((n) => n.name);
}

/** Windows that can show the user's own games start with them as soon as `names` has an entry. */
export function useOwnNames(): { names: string[]; ready: boolean } {
  const names = useMe();
  const revision = state.use((s) => s.revision);
  const found = useRemote(names.length ? JSON.stringify([names, revision]) : null, (signal) => ownNames(names, signal));
  // If the question fails, the window works as if nobody was known; its own request reports the problem.
  return { names: (names.length && found.data) || [], ready: !names.length || !!found.data || !!found.error };
}
