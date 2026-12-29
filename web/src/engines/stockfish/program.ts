// Runs Stockfish as WebAssembly. The program of the npm package `stockfish` is a worker itself and has its network inside.
import script from "stockfish/bin/stockfish-19.js?url&no-inline";
import program from "stockfish/bin/stockfish-19.wasm?url&no-inline";
import boot from "./boot.js?url&no-inline";

const STORE = "stockfish";
const absolute = (url: string) => new URL(url, self.location.origin).href;

export interface Program {
  send: (command: string) => void;
  close: () => void;
}

/** `onText` gets every line that Stockfish prints, `onFail` what ended it, `onShare` how much of it has arrived. */
export function startProgram(onText: (text: string) => void, onFail: (message: string) => void, onShare: (share: number) => void = () => {}): Program {
  const engine = new Worker(`${boot}#${encodeURIComponent(absolute(script))}`);
  engine.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (typeof data !== "string") return;
    if (data.startsWith("Aborted(")) onFail(data);
    else onText(data);
  };
  engine.onerror = (e) => {
    e.preventDefault();
    onFail(e.message || "Stockfish could not be loaded");
  };
  compile(onShare).then(
    (compiled) => engine.postMessage({ compiled }),
    (e: unknown) => onFail(e instanceof Error ? e.message : String(e)),
  );
  // What arrives before the WebAssembly waits in the program.
  return { send: (command) => engine.postMessage(command), close: () => engine.terminate() };
}

let coming: Promise<WebAssembly.Module> | null = null;
/** Has about 100 MB, so it goes with the last engine that uses it. */
let known: WeakRef<WebAssembly.Module> | null = null;

async function compile(onShare: (share: number) => void): Promise<WebAssembly.Module> {
  const ready = known?.deref();
  if (ready) return ready;
  coming ??= load(onShare).finally(() => (coming = null));
  const module = await coming;
  known = new WeakRef(module);
  return module;
}

/** The file is too much for the usual cache of some browsers. An older version makes room for it. */
async function load(onShare: (share: number) => void): Promise<WebAssembly.Module> {
  const url = absolute(program);
  // The browser may forbid storage. Then the file is loaded every time.
  const store = await globalThis.caches?.open(STORE).catch(() => undefined);
  const kept = await store?.match(url).catch(() => undefined);
  const response = kept ?? (await fetch(url));
  // For a file that is gone a server may answer with the page itself.
  if (!response.ok || response.headers.get("content-type") !== "application/wasm") throw new Error(`Stockfish could not be loaded (${response.status})`);
  if (store && !kept) {
    const old = (await store.keys()).filter((request) => request.url !== url);
    await Promise.all(old.map((request) => store.delete(request)));
    // Without room for it, it is loaded again next time.
    store.put(url, response.clone()).catch(() => {});
  }
  return WebAssembly.compileStreaming(counted(response, onShare));
}

function counted(response: Response, onShare: (share: number) => void): Response {
  const size = Number(response.headers.get("content-length"));
  if (!size || !response.body || response.headers.has("content-encoding")) return response;
  let at = 0;
  const count = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(part, controller) {
      at += part.length;
      onShare(Math.min(1, at / size));
      controller.enqueue(part);
    },
  });
  return new Response(response.body.pipeThrough(count), { headers: { "content-type": "application/wasm" } });
}
