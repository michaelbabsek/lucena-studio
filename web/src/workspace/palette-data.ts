// What the backend and the typed text itself contribute to the command palette.
import { useEffect, useState } from "react";
import { type GameRow, type Source, api } from "@/lib/api";
import { backend } from "@/lib/backend";
import { isLegalFen } from "@/lib/game";
import { type Person, type Who, labelOf, samePerson } from "@/lib/people";
import { type Found, findPeople } from "@/panels/player-api";
import { containsWords, englishOpening, fold, longestWord } from "./search";

export interface OpeningHit {
  eco: string;
  name: string;
  moves: string;
}
export interface GameHit extends GameRow {
  source: string;
}
/** Somebody the search offers. */
export interface PersonHit {
  who: Who;
  label: string;
  /** Missing until a database has told it. */
  games?: number;
  elo?: number | null;
  pinned?: boolean;
  /** Not known before: the answer to the next letters may replace it. */
  found?: boolean;
}
export interface Hits {
  /** The text these hits belong to. */
  query: string;
  openings: OpeningHit[];
  games: GameHit[];
  /** Databases that could not be searched. */
  failed: number;
}

const NONE: Hits = { query: "", openings: [], games: [], failed: 0 };
const PAUSE = 180;
/** The backend filters by one name; the other words are compared here. */
const FETCHED = 300;

/** Accepts positions without counters too, as many websites give them. */
export function readFen(text: string): string | null {
  const fields = text.trim().split(/\s+/);
  if (fields.length > 6 || !/^([1-8pnbrqkPNBRQK]+\/){7}[1-8pnbrqkPNBRQK]+$/.test(fields[0] ?? "")) return null;
  const fen = [...fields, ...["", "w", "-", "-", "0", "1"].slice(fields.length)].join(" ");
  return isLegalFen(fen) ? fen : null;
}
export const looksLikePgn = (text: string) => /^\s*(\[\w+\s+"|1\.\s*[a-hNBRQKO])/.test(text);

/**
 * Who fits the typed words, each person once: people the user already looked up (pinned ones first), then the finds of
 * the databases in their order. Known people are there at once and keep their place when the backend answers.
 */
export function mergePeople(query: string, known: readonly Person[], found: readonly Found[]): PersonHit[] {
  const fits = (...names: string[]) => names.some((name) => containsWords(query, name));
  const hits: PersonHit[] = known
    .filter((p) => fits(labelOf(p), ...p.who.map((m) => m.name)))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.seen - a.seen)
    .map((p) => ({ who: p.who, label: labelOf(p), pinned: p.pinned }));
  for (const f of found) {
    // The last answer stays until the next one is there; what no longer fits must not be opened by Enter.
    if (!fits(f.who.name)) continue;
    const hit = hits.find((h) => samePerson(h.who, [f.who]));
    if (hit) {
      hit.games = (hit.games ?? 0) + f.games;
      hit.elo = Math.max(hit.elo ?? 0, f.elo ?? 0) || null;
    } else hits.push({ who: [f.who], label: f.who.name, games: f.games, elo: f.elo, found: true });
  }
  return hits;
}

/** Whether a text can be a name: letters, and no command that is called like it. */
export const looksLikeName = (query: string, commands: readonly string[]) => /^[\p{L}\p{M}\s,.'’-]+$/u.test(query.trim()) && !commands.some((label) => containsWords(query, label));

/** The best hit is meant without doubt: somebody looked up before, or a frequent player whose surname was typed in full. */
export function surelyMeant(query: string, [best]: readonly PersonHit[]): boolean {
  return !!best && (!best.found || ((best.games ?? 0) >= 20 && fold(best.label).split(",")[0] === fold(query.trim())));
}

/** "Carlsen" means the player rather than an opening named after him, "Najdorf" the opening: nobody by that name plays much. */
export function meansOpening(query: string, openings: readonly OpeningHit[], hits: readonly PersonHit[]): boolean {
  const name = fold(query.trim());
  return openings.some((o) => fold(o.name).includes(`: ${name}`) || fold(o.name).startsWith(name)) && !surelyMeant(query, hits);
}

async function openings(query: string, signal: AbortSignal): Promise<OpeningHit[]> {
  const response = await backend(`/openings?${new URLSearchParams({ query: englishOpening(query) })}`, { signal });
  return response.ok ? ((await response.json()) as OpeningHit[]) : [];
}

async function gamesOf(query: string, source: string, signal: AbortSignal) {
  const player = longestWord(query);
  if (player.length < 2) return [];
  const { games } = await api.games({ source, filter: { player }, sort: "date", descending: true, limit: FETCHED, offset: 0 }, signal);
  const hits = games.filter((g) => containsWords(query, `${g.white} ${g.black} ${g.event} ${g.date}`));
  return hits.slice(0, 4).map((g) => ({ ...g, source }));
}

/** Searches openings and games shortly after typing stops. Older answers never replace newer ones. */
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
        games: done.flat(),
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

/** People by name over all databases, in one request that does not wait for the games. Empty text finds nobody. */
export function useFound(query: string, limit: number): { found: Found[]; searching: boolean; error: string | null } {
  const [answer, setAnswer] = useState<{ query: string; found: Found[]; error: string | null }>({ query: "", found: [], error: null });
  const text = query.trim();
  const wanted = !!text && !readFen(text) && !looksLikePgn(text);
  useEffect(() => {
    if (!wanted) return setAnswer({ query: "", found: [], error: null });
    const abort = new AbortController();
    const timer = setTimeout(() => {
      findPeople(text, limit, abort.signal).then(
        (found) => !abort.signal.aborted && setAnswer({ query: text, found, error: null }),
        (e: unknown) => !abort.signal.aborted && setAnswer({ query: text, found: [], error: e instanceof Error ? e.message : String(e) }),
      );
    }, PAUSE / 2);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [text, wanted, limit]);
  return { found: wanted ? answer.found : [], searching: wanted && answer.query !== text, error: wanted ? answer.error : null };
}
