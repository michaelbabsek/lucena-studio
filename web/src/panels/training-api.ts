// The training endpoints of the backend and the state of the running search.
import { ApiError, api } from "@/lib/api";
import { backend } from "@/lib/backend";
import { createStore } from "@/lib/store";
import type { Grade } from "./training-logic";

export type Deck = "mine" | "classics";
export interface Score {
  cp: number | null;
  mate: number | null;
  /** Expected score of the side that solves the exercise, 0 to 100. */
  win: number;
  /** Continuation from the exercise position, starting with the move itself. */
  line: string[];
}
export interface Exercise {
  id: number;
  game: { id: number; white: string; black: string; date: string; event: string };
  ply: number;
  fen: string;
  previous: string | null;
  played: string;
  best: string;
  loss: number;
  bestScore: Score;
  playedScore: Score;
  phase: Phase;
  theme: Theme;
  box: number;
  reviews: number;
  times: number;
}
export const PHASES = ["opening", "middlegame", "endgame"] as const;
export const THEMES = ["hungPiece", "missedPiece", "missedMate", "allowedMate", "other"] as const;
export type Phase = (typeof PHASES)[number];
export type Theme = (typeof THEMES)[number];
export interface Activity {
  day: number;
  count: number;
  solved: number;
}
export interface Overview {
  names: string[];
  suggestions: { name: string; games: number }[];
  games: number;
  searched: number;
  classics: number;
  exercises: number;
  learned: number;
  due: number;
  fresh: number;
  waiting: number;
  boxes: number[];
  groups: Partial<Record<Phase | Theme, { count: number; learned: number }>>;
  nextDue: number | null;
  today: number;
  streak: number;
  activity: Activity[];
}
export interface Judged {
  verdict: "best" | "good" | "better" | "wrong";
  score: Score;
}
export interface Progress {
  running: boolean;
  games: number;
  done: number;
  found: number;
  progress: number;
  seconds: number;
  message: string | null;
}
export interface DeckQuery {
  deck: Deck;
  threshold: number;
  focus?: string;
  more?: boolean;
  skip?: number;
}

async function call<T>(method: string, path: string, value?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await backend(`/training${path}`, {
    method,
    signal,
    ...(value === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(value) }),
  });
  const text = await response.text();
  const data: unknown = text ? JSON.parse(text) : null;
  if (!response.ok) throw new ApiError(data && typeof data === "object" && "error" in data ? String(data.error) : response.statusText);
  return data as T;
}

const query = (q: DeckQuery) => {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined) params.set(k, String(v));
  return params;
};

export const training = {
  overview: (q: DeckQuery, signal?: AbortSignal) => call<Overview>("GET", `?${query(q)}`, undefined, signal),
  next: (q: DeckQuery, signal?: AbortSignal) => call<{ exercise: Exercise | null; left: number }>("GET", `/next?${query(q)}`, undefined, signal),
  answer: (id: number, uci: string) => call<Judged>("POST", `/${id}/answer`, { uci }),
  review: (id: number, grade: Grade) => call<{ box: number; days: number }>("POST", `/${id}/review`, { grade }),
  hide: (id: number) => call<null>("DELETE", `/${id}`),
};

/** One search at a time, visible in every training window. `finished` counts up with every stored batch, `done` is set when one ends. */
export const search = createStore<{ progress: Progress | null; finished: number; done: boolean }>({ progress: null, finished: 0, done: false });

let watching = false;
/** Follows a running search; harmless when there is none. */
export async function watchSearch() {
  if (watching) return;
  watching = true;
  try {
    for (;;) {
      const progress = await call<Progress>("GET", "/scan");
      search.set((s) => ({
        progress,
        done: progress.running ? false : s.done || !!s.progress?.running,
        finished: s.finished + (s.progress && (progress.done !== s.progress.done || progress.running !== s.progress.running) ? 1 : 0),
      }));
      if (!progress.running) return;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  } finally {
    watching = false;
  }
}

export async function startSearch(deck: Deck, games: number) {
  await call("POST", "/scan", { deck, games });
  search.set({ progress: { running: true, games: 0, done: 0, found: 0, progress: 0, seconds: 0, message: null } });
  await watchSearch();
}

export const stopSearch = () => call<null>("DELETE", "/scan");

/** Whose mistakes are searched. The backend keeps the names under a setting that is older than this window. */
export const saveNames = (names: string[]) => api.saveSetting("player", names);
