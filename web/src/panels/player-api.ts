// What the backend tells about a person beyond the lists of games: the search, the moves and where the games come from.
import { ApiError, type Filter } from "@/lib/api";
import { backend } from "@/lib/backend";
import { useRemote } from "@/lib/data";
import type { Member, Who } from "@/lib/people";
import { state } from "@/lib/state";

export type Side = "white" | "black";

export interface Found {
  who: Member;
  games: number;
  /** Highest rating. */
  elo: number | null;
  last: string;
}
/** Results from the player's side. */
export interface Tally {
  games: number;
  win: number;
  draw: number;
  loss: number;
}
export interface PlayerMove {
  san: string;
  uci: string;
  tally: Tally;
  last: string;
}
export interface PlayerGame {
  source: string;
  id: number;
  /** The player had White. */
  white: boolean;
  opponent: string;
  opponentElo: number | null;
  outcome: "win" | "draw" | "loss" | "open";
  date: string;
  event: string;
  opening: string | null;
}
export interface PlayerExplorer {
  /** Games of the person that reached the position. */
  total: Tally;
  moves: PlayerMove[];
  /** Newest first, at most 20. */
  games: PlayerGame[];
}
type PlayerSource = Member & { games: number };

async function get<T>(path: string, values: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(values)) if (v !== undefined) query.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  const response = await backend(`/people${path}?${query}`, { signal });
  const body = (await response.json().catch(() => null)) as T | { error: string } | null;
  if (!response.ok) throw new ApiError(body && typeof body === "object" && "error" in body ? body.error : response.statusText);
  return body as T;
}

/** Over all databases, best hits first. */
export const findPeople = (q: string, limit = 12, signal?: AbortSignal) => get<Found[]>("", { q, limit }, signal);
export const playerExplorer = (who: Who, side: Side, fen: string, filter: Filter, signal?: AbortSignal) =>
  get<PlayerExplorer>("/explorer", { who, side, fen, filter }, signal);

const useRevision = () => state.use((s) => s.revision);
export function usePeople(q: string | null, limit = 12) {
  const revision = useRevision();
  return useRemote(q === null ? null : JSON.stringify(["people", q, limit, revision]), (signal) => findPeople(q ?? "", limit, signal));
}
/** The databases and names that the games of a person come from. */
export function usePlayerSources(who: Who) {
  const revision = useRevision();
  return useRemote(JSON.stringify(["sources", who, revision]), (signal) => get<PlayerSource[]>("/sources", { who }, signal));
}
