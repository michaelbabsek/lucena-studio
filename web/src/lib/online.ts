// Requests to other services. They run in the browser and only after the user asked for them.
import type { Explorer, MoveStat } from "./api";

export class OnlineError extends Error {
  constructor(readonly code: "offline" | "limit" | "notFound" | "failed") {
    super(code);
  }
}

async function get(url: string, signal?: AbortSignal, accept = "application/json"): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { signal, headers: { accept }, credentials: "omit", referrerPolicy: "no-referrer" });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new OnlineError("offline");
  }
  if (response.status === 429) throw new OnlineError("limit");
  if (response.status === 404) throw new OnlineError("notFound");
  if (!response.ok) throw new OnlineError("failed");
  return response;
}

interface LichessGame {
  id: string;
  winner: "white" | "black" | null;
  white: { name: string; rating: number };
  black: { name: string; rating: number };
  year?: number;
  month?: string;
}
interface LichessExplorer {
  white: number;
  draws: number;
  black: number;
  moves: (Omit<MoveStat, "averageElo"> & { averageRating?: number })[];
  topGames: LichessGame[];
}

const cache = new Map<string, Explorer>();
let queue: Promise<unknown> = Promise.resolve();
let pausedUntil = 0;

export function convertMasters(data: LichessExplorer): Explorer {
  return {
    total: data.white + data.draws + data.black,
    moves: data.moves.map((m) => ({
      san: m.san,
      uci: { e1h1: "e1g1", e1a1: "e1c1", e8h8: "e8g8", e8a8: "e8c8" }[m.san.startsWith("O-O") ? m.uci : ""] ?? m.uci,
      white: m.white,
      draws: m.draws,
      black: m.black,
      averageElo: m.averageRating ?? null,
    })),
    games: data.topGames.map((g) => ({
      id: g.id,
      collection: 0,
      white: g.white.name,
      black: g.black.name,
      whiteElo: g.white.rating,
      blackElo: g.black.rating,
      result: g.winner === "white" ? "1-0" : g.winner === "black" ? "0-1" : "1/2-1/2",
      date: g.month ?? String(g.year ?? ""),
      event: "",
      eco: "",
      plies: 0,
      annotated: false,
    })),
  };
}

/** Lichess allows one request at a time and asks for a pause of a minute after a 429. */
export function masters(fen: string, signal: AbortSignal): Promise<Explorer> {
  const known = cache.get(fen);
  if (known) return Promise.resolve(known);
  const run = async () => {
    signal.throwIfAborted();
    if (Date.now() < pausedUntil) throw new OnlineError("limit");
    try {
      const url = `https://explorer.lichess.org/masters?${new URLSearchParams({ fen, moves: "12", topGames: "8" })}`;
      const result = convertMasters((await (await get(url, signal)).json()) as LichessExplorer);
      if (cache.size > 500) cache.delete(cache.keys().next().value ?? "");
      cache.set(fen, result);
      return result;
    } catch (e) {
      if (e instanceof OnlineError && e.code === "limit") pausedUntil = Date.now() + 60_000;
      throw e;
    }
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}

export async function mastersPgn(id: string): Promise<string> {
  return (await get(`https://explorer.lichess.org/masters/pgn/${encodeURIComponent(id)}`, undefined, "application/x-chess-pgn")).text();
}

export type Service = "lichess" | "chesscom";
export const validName = (name: string) => /^[A-Za-z0-9_-]{2,30}$/.test(name);

/** Yields PGN chunks of an account's games, newest account month last. `since` is a Unix time in ms. */
export async function* accountGames(service: Service, name: string, since: number | undefined, signal: AbortSignal): AsyncGenerator<string> {
  if (!validName(name)) throw new OnlineError("notFound");
  if (service === "lichess") {
    const params = new URLSearchParams({ clocks: "false", evals: "false", opening: "true" });
    if (since) params.set("since", String(since));
    yield await (await get(`https://lichess.org/api/games/user/${name}?${params}`, signal, "application/x-chess-pgn")).text();
    return;
  }
  const base = `https://api.chess.com/pub/player/${name.toLowerCase()}/games`;
  const { archives } = (await (await get(`${base}/archives`, signal)).json()) as { archives: string[] };
  const first = since ? new Date(since).toISOString().slice(0, 7).replace("-", "/") : "";
  for (const url of archives) {
    const month = /\/(\d{4}\/\d{2})$/.exec(url)?.[1];
    // Only follow addresses of the expected form, never what a response names freely.
    if (month && month >= first) yield await (await get(`${base}/${month}/pgn`, signal, "application/x-chess-pgn")).text();
  }
}
