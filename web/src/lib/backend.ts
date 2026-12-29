// The way to the storage and the searches of the program, which run as WebAssembly in a worker (`backend/worker.ts`).
// Asked like a server, but nothing leaves the browser.
import type { Ask, Loading, Say } from "@/backend/messages";

export interface Connection {
  onopen: (() => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onclose: (() => void) | null;
  send: (text: string) => void;
  close: () => void;
}

interface Waiting {
  resolve: (response: Response) => void;
  release: () => void;
}

let worker: Worker | null = null;
let next = 1;
const waiting = new Map<number, Waiting>();
const connections = new Map<number, Connection>();
let loading: Loading[] = [];
const listeners = new Set<() => void>();

function hear({ data: said }: MessageEvent<Say>): void {
  if (said.type === "response") {
    const request = waiting.get(said.id);
    waiting.delete(said.id);
    request?.release();
    const empty = [204, 205, 304].includes(said.status);
    request?.resolve(new Response(empty ? null : said.body, { status: said.status, headers: said.kind ? { "content-type": said.kind } : {} }));
  } else if (said.type === "text") connections.get(said.id)?.onmessage?.({ data: said.text });
  else if (said.type === "closed") {
    const connection = connections.get(said.id);
    connections.delete(said.id);
    connection?.onclose?.();
  } else if (said.type === "references") {
    loading = said.loading;
    for (const listener of listeners) listener();
  } else {
    gone = true;
    location.reload();
  }
}

function tell(ask: Ask): void {
  if (!worker) {
    worker = new Worker(new URL("../backend/worker.ts", import.meta.url), { type: "module", name: "lucena" });
    worker.onmessage = hear;
    worker.onerror = (e) => {
      const body = new TextEncoder().encode(JSON.stringify({ error: e.message || "the program could not be loaded" }));
      for (const id of [...waiting.keys()]) hear({ data: { type: "response", id, status: 503, kind: "application/json", body } } as MessageEvent<Say>);
    };
  }
  worker.postMessage(ask);
}

/** Asks like `fetch`. `path` begins with a slash, for example "/collections?source=mine". */
export function backend(path: string, { method = "GET", body, signal }: RequestInit = {}): Promise<Response> {
  if (body !== undefined && body !== null && typeof body !== "string" && !(body instanceof Blob)) throw new TypeError("the body has to be text or a file");
  // What the user puts in should stay, also when the disk gets full.
  if (method !== "GET") void keep();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason as Error);
    const id = next++;
    const abort = () => {
      waiting.delete(id);
      tell({ type: "cancel", id });
      reject(signal?.reason as Error);
    };
    signal?.addEventListener("abort", abort, { once: true });
    waiting.set(id, { resolve, release: () => signal?.removeEventListener("abort", abort) });
    tell({ type: "request", id, method, path, body: body ?? undefined });
  });
}

/** A conversation about work that takes a while: used like a WebSocket. */
export function connect(path: string): Connection {
  const id = next++;
  const connection: Connection = {
    onopen: null,
    onmessage: null,
    onclose: null,
    send: (text) => connections.has(id) && tell({ type: "send", id, text }),
    close: () => {
      if (connections.delete(id)) tell({ type: "close", id });
    },
  };
  connections.set(id, connection);
  tell({ type: "connect", id, path });
  queueMicrotask(() => connections.has(id) && connection.onopen?.());
  return connection;
}

let gone = false;
/** Another storage has taken the place of the one this page has loaded, so nothing of the page may be saved any more. */
export const replaced = () => gone;

let asked = false;
async function keep(): Promise<void> {
  if (asked) return;
  asked = true;
  await navigator.storage?.persist?.().catch(() => false);
}

/** The reference databases that are still being downloaded. They come by themselves the first time. */
export const references = {
  loading: () => loading,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

declare global {
  interface Window {
    /** For the browser tests. */
    lucena: { backend: typeof backend; connect: typeof connect };
  }
}
if (typeof window !== "undefined") window.lucena = { backend, connect };
