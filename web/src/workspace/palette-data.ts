// What the server and the typed text itself contribute to the command palette.
import { useEffect, useState } from "react";
import { type GameRow, type Source, api } from "@/lib/api";
import { isLegalFen } from "@/lib/game";
import { containsWords, englishOpening, longestWord } from "./search";

export interface OpeningHit {
  eco: string;
  name: string;
  moves: string;
}
export interface GameHit extends GameRow {
  source: string;
}
export interface PlayerHit {
  name: string;
  source: string;
  games: number;
  rating: number | null;
}
export interface Hits {
  /** The text these hits belong to. */
  query: string;
  openings: OpeningHit[];
  players: PlayerHit[];
  games: GameHit[];
  /** Databases that could not be searched. */
  failed: number;
}

const NONE: Hits = { query: "", openings: [], players: [], games: [], failed: 0 };
const PAUSE = 180;
/** The server filters by one name; the other words are compared here. */
const FETCHED = 300;

/** Accepts positions without counters too, as many websites give them. */
export function readFen(text: string): string | null {
  const fields = text.trim().split(/\s+/);
  if (fields.length > 6 || !/^([1-8pnbrqkPNBRQK]+\/){7}[1-8pnbrqkPNBRQK]+$/.test(fields[0] ?? "")) return null;
  const fen = [...fields, ...["", "w", "-", "-", "0", "1"].slice(fields.length)].join(" ");
  return isLegalFen(fen) ? fen : null;
}
export const looksLikePgn = (text: string) => /^\s*(\[\w+\s+"|1\.\s*[a-hNBRQKO])/.test(text);

/** Everyone whose name contains the typed words, with the number of games among the fetched ones. */
export function playersIn(query: string, source: string, games: GameRow[]): PlayerHit[] {
  const found = new Map<string, PlayerHit>();
  for (const g of games)
    for (const [name, rating] of [[g.white, g.whiteElo], [g.black, g.blackElo]] as const) {
      if (!containsWords(query, name)) continue;
      const known = found.get(name);
      if (known) known.games++;
      else found.set(name, { name, source, games: 1, rating });
    }
  return [...found.values()].sort((a, b) => b.games - a.games);
}

async function openings(query: string, signal: AbortSignal): Promise<OpeningHit[]> {
  const response = await fetch(`/api/openings?${new URLSearchParams({ query: englishOpening(query) })}`, { signal });
  return response.ok ? ((await response.json()) as OpeningHit[]) : [];
}

async function gamesOf(query: string, source: string, signal: AbortSignal) {
  const player = longestWord(query);
  if (player.length < 2) return { players: [], games: [] };
  const { games } = await api.games({ source, filter: { player }, sort: "date", descending: true, limit: FETCHED, offset: 0 }, signal);
  const hits = games.filter((g) => containsWords(query, `${g.white} ${g.black} ${g.event} ${g.date}`));
  return { players: playersIn(query, source, games), games: hits.slice(0, 4).map((g) => ({ ...g, source })) };
}

/** Searches openings, players and games shortly after typing stops. Older answers never replace newer ones. */
export function useHits(query: string, sources: Source[] | undefined): { hits: Hits; searching: boolean } {
  const [hits, setHits] = useState(NONE);
  const text = query.trim();
  const wanted = text.length >= 2 && !readFen(text) && !looksLikePgn(text);
  const ids = ["mine", ...(sources ?? []).map((s) => s.id)].join(" ");
  useEffect(() => {
    if (!wanted) return setHits({ ...NONE, query: text });
    const abort = new AbortController();
    const search = async () => {
      const [named, ...databases] = await Promise.allSettled([openings(text, abort.signal), ...ids.split(" ").map((id) => gamesOf(text, id, abort.signal))] as const);
      if (abort.signal.aborted) return;
      const done = databases.flatMap((d) => (d.status === "fulfilled" ? [d.value] : []));
      setHits({
        query: text,
        openings: named.status === "fulfilled" ? named.value.slice(0, 5) : [],
        players: done.flatMap((d) => d.players.slice(0, 3)).slice(0, 5),
        games: done.flatMap((d) => d.games),
        failed: databases.length - done.length,
      });
    };
    const timer = setTimeout(() => void search(), PAUSE);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [text, wanted, ids]);
  return { hits: wanted ? hits : NONE, searching: wanted && hits.query !== text };
}
