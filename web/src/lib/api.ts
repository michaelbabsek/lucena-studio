import { backend } from "./backend";
import type { Who } from "./people";
export interface Source {
  id: string;
  name: string;
  games: number;
}
/** The databases that take games: the user's own, and the accounts of other people. */
export type Target = "mine" | "online";
export interface Collection {
  id: number;
  name: string;
  parent: number | null;
  games: number;
  /** Holds demo games, which are left out unless the filter names the folder. */
  sample: boolean;
}
export interface GameRow {
  id: number;
  collection: number;
  white: string;
  black: string;
  whiteElo: number | null;
  blackElo: number | null;
  result: string;
  date: string;
  event: string;
  eco: string;
  plies: number;
  annotated: boolean;
}
export type Speed = "classical" | "rapid" | "blitz" | "bullet" | "correspondence";
/** A game in a list, with what its headers say beyond the columns. */
export interface ListedGame extends GameRow {
  source: string;
  /** The side of the player the list is about: `who`, or else `me` or `player` of the filter. */
  side: "white" | "black" | null;
  speed: Speed | null;
  /** Empty if unknown. */
  round: string;
}
/** Seen from the player the list is about; without one, White's wins, draws and Black's wins. */
export interface GameTally {
  win: number;
  draw: number;
  loss: number;
}
export interface GameList {
  total: number;
  tally: GameTally;
  games: ListedGame[];
}
/** The games of one database, or those of a person in all databases, each game once. */
export type GamesOf = { source: string; who?: undefined } | { who: Who; source?: undefined };
export interface Count {
  value: string;
  games: number;
}
export interface Filter {
  collection?: number;
  /** Words of a name, or a whole name in quotes; semicolons separate several spellings. */
  player?: string;
  /** The side of `me`, or else of `player`. */
  color?: "white" | "black";
  result?: string;
  minElo?: number;
  maxElo?: number;
  /** Whose rating has to be within the limits; both players if missing. */
  eloOf?: "any" | "own" | "opponent";
  from?: string;
  to?: string;
  eco?: string;
  event?: string;
  minMoves?: number;
  maxMoves?: number;
  annotated?: boolean;
  fen?: string;
  /** Who plays against the player the list is about; written like `player`. */
  opponent?: string;
  speeds?: Speed[];
  /**
   * Headers of the PGN by name, for example { Round: "4", Title: "GM" }. Finds parts of the value in any case; quotes ask
   * for exactly this one. "Title" also means WhiteTitle and BlackTitle: that of the opponent if the list is about a
   * player, otherwise of either side.
   */
  tags?: Record<string, string>;
}
/** The own and opponent orders need `me` or `player` in the filter. */
export type Sort = "date" | "white" | "black" | "whiteElo" | "blackElo" | "elo" | "ownElo" | "opponentElo" | "opponent" | "moves" | "result" | "event" | "eco";
export interface MoveStat {
  san: string;
  uci: string;
  white: number;
  draws: number;
  black: number;
  averageElo: number | null;
}
export interface Explorer {
  total: number;
  moves: MoveStat[];
  games: (Omit<GameRow, "id"> & { id: number | string })[];
}
export interface EngineInfo {
  id: string;
  name: string;
  family: string;
  kind: "search" | "policy";
  /** Strength of a network that has only one. */
  /** Lowest and highest strength of a network where it can be chosen. */
  elo: [number, number] | null;
}
export interface JobState {
  imported: number;
  duplicates: number;
  failed: number;
  errors: { game: number; label: string; reason: string }[];
  done: boolean;
  message: string | null;
  progress: number;
}

export class ApiError extends Error {}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const response = await backend(path, init);
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const message = body && typeof body === "object" && "error" in body ? String(body.error) : response.statusText;
    throw new ApiError(message);
  }
  return response;
}

const json = async <T>(path: string, init?: RequestInit) => (await (await request(path, init)).json()) as T;

const body = (method: string, value: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(value),
});

const query = (values: Record<string, unknown>) => {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(values)) if (v !== undefined) params.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  return params;
};

export const api = {
  sources: () => json<Source[]>("/sources"),
  engines: () => json<EngineInfo[]>("/engines"),
  collections: (source: Target = "mine") => json<Collection[]>(`/collections?${query({ source })}`),
  createCollection: (name: string, parent?: number, source: Target = "mine") => json<{ id: number }>(`/collections?${query({ source })}`, body("POST", { name, parent })),
  renameCollection: (id: number, name: string) => request(`/collections/${id}`, body("PUT", { name })),
  deleteCollection: (id: number, source: Target = "mine") => request(`/collections/${id}?${query({ source })}`, { method: "DELETE" }),
  games: (q: GamesOf & { filter: Filter; sort: Sort; descending: boolean; limit: number; offset: number }, signal?: AbortSignal) =>
    json<GameList>(`/games?${query(q)}`, { signal }),
  /** Headers that the games have beyond the usual columns, most frequent first. */
  gameFields: (of: GamesOf, signal?: AbortSignal) => json<Count[]>(`/games/fields?${query({ ...of })}`, { signal }),
  /** Values of a field among the games of a filter, most frequent first: "player", "opponent", "event", "eco" or a header. */
  gameValues: (q: GamesOf & { filter: Filter; field: string; q?: string; limit?: number }, signal?: AbortSignal) => json<Count[]>(`/games/values?${query(q)}`, { signal }),
  pgn: async (source: string, id: number) => (await request(`/games/${encodeURIComponent(source)}/${id}/pgn`)).text(),
  createGame: (collection: number, pgn: string) => json<{ id: number }>("/games", body("POST", { collection, pgn })),
  replaceGame: (id: number, pgn: string) => request(`/games/${id}`, body("PUT", { pgn })),
  exportGames: async (selection: { source: string; ids?: number[]; filter?: Filter } | { who: Who; filter: Filter } | { refs: [source: string, id: number][] }) =>
    (await request("/games/export", body("POST", selection))).blob(),
  deleteGames: (ids: number[]) => json<{ changed: number }>("/games/delete", body("POST", { ids })),
  moveGames: (ids: number[], collection: number) => json<{ changed: number }>("/games/move", body("POST", { ids, collection })),
  startImport: (collection: number, keepDuplicates: boolean, data: Blob | string, source: Target = "mine") =>
    json<{ job: number }>(`/import?${query({ source, collection, keepDuplicates })}`, { method: "POST", body: data }),
  job: (id: number) => json<JobState>(`/jobs/${id}`),
  explorer: (source: string, fen: string, filter: Filter, signal?: AbortSignal) =>
    json<Explorer>(`/explorer?${query({ source, fen, filter })}`, { signal }),
  opening: (fen: string, signal?: AbortSignal) => json<{ eco: string; name: string } | null>(`/opening?${query({ fen })}`, { signal }),
  setting: <T>(key: string) => json<T | null>(`/settings/${key}`),
  /** Games, repertoires and settings as one database file. */
  backup: async (source: Target = "mine") => (await request(`/backup?${query({ source })}`)).blob(),
  /** Puts such a file in the place of everything there is, or of the games from other accounts, at the next `restart`. */
  restore: (file: Blob, source: Target = "mine") => request(`/restore?${query({ source })}`, { method: "POST", body: file }),
  /** Takes nothing from `restore` after all. */
  keepOwn: () => request("/restore", { method: "DELETE" }),
  /** Loads all tabs again. */
  restart: () => request("/restart", { method: "POST" }),
  saveSetting: (key: string, value: unknown) => request(`/settings/${key}`, body("PUT", value)),
};
