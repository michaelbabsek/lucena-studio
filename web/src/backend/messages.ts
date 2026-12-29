// What the page and the worker with the storage say to each other, and the workers of several tabs among themselves.

export type Ask =
  | { type: "request"; id: number; method: string; path: string; body?: string | Blob }
  | { type: "cancel"; id: number }
  | { type: "connect"; id: number; path: string }
  | { type: "send"; id: number; text: string }
  | { type: "close"; id: number };

export type Say =
  | { type: "response"; id: number; status: number; kind: string; body: Uint8Array<ArrayBuffer> | Blob }
  | { type: "text"; id: number; text: string }
  | { type: "closed"; id: number }
  /** A reference database has arrived, or part of it. */
  | { type: "references"; loading: Loading[] }
  /** The storage was replaced, so that everything has to start again. */
  | { type: "reload" };

export interface Loading {
  id: string;
  name: string;
  /** 0 to 1. */
  share: number;
}
