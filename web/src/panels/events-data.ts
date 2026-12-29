import { ApiError, type Filter } from "@/lib/api";
import { backend } from "@/lib/backend";

export type EventKind = "roundRobin" | "swiss" | "knockout" | "team" | "match" | "arena" | "excerpt";
export const kinds: EventKind[] = ["roundRobin", "swiss", "knockout", "team", "match", "arena", "excerpt"];

export interface Player {
  name: string;
  title: string | null;
  elo: number | null;
}
export interface EventSummary {
  key: string;
  name: string;
  from: string;
  to: string;
  games: number;
  players: number;
  rounds: number;
  averageElo: number | null;
  top: Player[];
  kind: EventKind;
  engines: boolean;
  /** Every game of every known player is there, so places can be given. */
  complete: boolean;
}
export interface Standing extends Player {
  group: number;
  rank: number | null;
  points: number;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  missing: number;
  opponents: number | null;
  performance: number | null;
  tiebreak: number | null;
}
export interface Pairing {
  id: number;
  board: number | null;
  /** Positions in `standings`. */
  white: number;
  black: number;
  result: string;
  eco: string;
  plies: number;
}
export interface Round {
  number: number | null;
  name: string;
  extra: boolean;
  from: string;
  to: string;
  boards: number;
  games: Pairing[];
}
export interface OpeningStat {
  eco: string;
  name: string;
  white: number;
  draws: number;
  black: number;
  variations: OpeningStat[];
}
export interface EventDetail {
  summary: EventSummary;
  siblings: { key: string; name: string; games: number }[];
  filter: Filter;
  timeControl: string | null;
  groups: number;
  expectedRounds: number;
  missingGames: number;
  standings: Standing[];
  rounds: Round[];
  openings: OpeningStat[];
}

async function get<T>(path: string, query: Record<string, string>, signal: AbortSignal): Promise<T> {
  const response = await backend(`${path}?${new URLSearchParams(query)}`, { signal });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(body?.error ?? response.statusText);
  }
  return (await response.json()) as T;
}

export const loadEvents = (source: string, signal: AbortSignal) => get<EventSummary[]>("/events", { source }, signal);
export const loadEvent = (source: string, key: string, signal: AbortSignal) => get<EventDetail>("/events/detail", { source, key }, signal);
