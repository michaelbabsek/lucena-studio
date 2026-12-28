// Loads the moves of a player: answers that were seen stay at hand, so that stepping back is instant.
import type { Filter } from "@/lib/api";
import { useRemote } from "@/lib/data";
import { type Who, encode } from "@/lib/people";
import { state } from "@/lib/state";
import { lastWithGames } from "./explorer-data";
import { type PlayerExplorer, type Side, playerExplorer } from "./player-api";
import { isStart, otherSide } from "./player-explorer-logic";

export interface Answer {
  /** The question this belongs to. While a new one loads, the older answer stays visible. */
  key: string;
  person: string;
  fen: string;
  side: Side;
  data: PlayerExplorer;
  /** Games that reached the position when the player had the other colour. */
  other: number;
}

const KEPT = 120;
const answers = new Map<string, PlayerExplorer>();

async function ask(who: Who, side: Side, fen: string, filter: Filter, signal: AbortSignal): Promise<PlayerExplorer> {
  const key = JSON.stringify([who, side, fen, filter, state.get().revision]);
  const known = answers.get(key);
  if (known) return known;
  const data = await playerExplorer(who, side, fen, filter, signal);
  answers.set(key, data);
  const [oldest] = answers.keys();
  if (answers.size > KEPT && oldest !== undefined) answers.delete(oldest);
  return data;
}

/** Stepping quickly through a game must not ask for every position on the way. */
const pause = (signal: AbortSignal) =>
  new Promise<void>((done, stop) => {
    const timer = setTimeout(done, 40);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      stop(new DOMException("aborted", "AbortError"));
    });
  });

export function useAnswer(who: Who, side: Side, fen: string, filter: Filter, active: boolean) {
  const revision = state.use((s) => s.revision);
  const person = encode(who);
  const key = JSON.stringify([person, side, fen, filter, revision]);
  const { data, error, loading, reload } = useRemote<Answer>(active ? key : null, async (signal) => {
    if (!answers.has(JSON.stringify([who, side, fen, filter, revision]))) await pause(signal);
    const [own, other] = await Promise.all([ask(who, side, fen, filter, signal), isStart(fen) ? undefined : ask(who, otherSide(side), fen, filter, signal)]);
    return { key, person, fen, side, data: own, other: other?.total.games ?? 0 };
  });
  // Another person's moves are never shown under this name, not even for a moment.
  const answer = data?.person === person ? data : undefined;
  return { answer, fresh: answer?.key === key, error: loading ? null : error, reload };
}

/** Index of the last position on the way that the player reached; only looked for when it is needed. */
export function useLastKnown(who: Who, side: Side, fens: string[], filter: Filter, active: boolean): number | null {
  const revision = state.use((s) => s.revision);
  const key = JSON.stringify(["end", who, side, fens, filter, revision]);
  const { data } = useRemote(active ? key : null, async (signal) => ({
    key,
    at: await lastWithGames(fens, async (fen) => (await ask(who, side, fen, filter, signal)).total.games > 0),
  }));
  return data?.key === key ? data.at : null;
}
