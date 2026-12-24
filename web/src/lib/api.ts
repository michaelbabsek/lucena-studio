export interface Source {
  id: string;
  name: string;
  games: number;
}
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
export interface Filter {
  collection?: number;
  /** Words of a name, or a whole name in quotes; semicolons separate several spellings. */
  player?: string;
  /** The user, written like `player`. Leaves out no game, but colour, "win", "loss", "own" and "opponent" are meant from this side. */
  me?: string;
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
  rating: number | null;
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
  const response = await fetch(`/api${path}`, init);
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
  collections: () => json<Collection[]>("/collections"),
  createCollection: (name: string, parent?: number) => json<{ id: number }>("/collections", body("POST", { name, parent })),
  renameCollection: (id: number, name: string) => request(`/collections/${id}`, body("PUT", { name })),
  deleteCollection: (id: number) => request(`/collections/${id}`, { method: "DELETE" }),
  games: (q: { source: string; filter: Filter; sort: Sort; descending: boolean; limit: number; offset: number }, signal?: AbortSignal) =>
    json<{ total: number; games: GameRow[] }>(`/games?${query(q)}`, { signal }),
  pgn: async (source: string, id: number) => (await request(`/games/${encodeURIComponent(source)}/${id}/pgn`)).text(),
  createGame: (collection: number, pgn: string) => json<{ id: number }>("/games", body("POST", { collection, pgn })),
  replaceGame: (id: number, pgn: string) => request(`/games/${id}`, body("PUT", { pgn })),
  exportGames: async (selection: { source: string; ids?: number[]; filter?: Filter }) =>
    (await request("/games/export", body("POST", selection))).blob(),
  deleteGames: (ids: number[]) => json<{ changed: number }>("/games/delete", body("POST", { ids })),
  moveGames: (ids: number[], collection: number) => json<{ changed: number }>("/games/move", body("POST", { ids, collection })),
  startImport: (collection: number, keepDuplicates: boolean, data: Blob | string) =>
    json<{ job: number }>(`/import?${query({ collection, keepDuplicates })}`, { method: "POST", body: data }),
  job: (id: number) => json<JobState>(`/jobs/${id}`),
  explorer: (source: string, fen: string, filter: Filter, signal?: AbortSignal) =>
    json<Explorer>(`/explorer?${query({ source, fen, filter })}`, { signal }),
  opening: (fen: string, signal?: AbortSignal) => json<{ eco: string; name: string } | null>(`/opening?${query({ fen })}`, { signal }),
  setting: <T>(key: string) => json<T | null>(`/settings/${key}`),
  saveSetting: (key: string, value: unknown) => request(`/settings/${key}`, body("PUT", value)),
};
