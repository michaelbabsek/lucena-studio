// Runs the storage. Files in the private folder of the page can only be read and written this way in a worker.
import init, { Database } from "../pkg/lucena_browser.js";

let memory;
const ready = init().then((wasm) => ((memory = wasm.memory), Database.open()));

/** Downloads to a file of its own first, so that the database never has to be in memory. */
async function download(id, url, progress) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const total = Number(response.headers.get("content-length"));
  const folder = await navigator.storage.getDirectory();
  const file = await (await folder.getFileHandle(`${id}.part`, { create: true })).createSyncAccessHandle();
  try {
    file.truncate(0);
    let size = 0;
    for await (const piece of response.body) {
      size += file.write(piece, { at: size });
      progress(size / total);
    }
    if (size !== total) throw new Error("the download is incomplete");
    (await ready).keep(id, size, (at, length) => {
      const bytes = new Uint8Array(Math.min(length, size - at));
      file.read(bytes, { at });
      return bytes;
    });
  } finally {
    file.close();
    await folder.removeEntry(`${id}.part`);
  }
}

const reader = new FileReaderSync();
const calls = {
  open: async () => void (await ready),
  reference: async ({ id, url }, progress) => {
    const db = await ready;
    if (db.has(id)) return "here";
    await download(id, url, progress);
    return "downloaded";
  },
  import: async ({ folder, file }) =>
    JSON.parse((await ready).import(folder, (at, length) => new Uint8Array(reader.readAsArrayBuffer(file.slice(at, at + length))))),
  explorer: async ({ source, fen, filter }) => JSON.parse((await ready).explorer(source, fen, JSON.stringify(filter ?? {}))),
  memory: async () => (await ready, memory.buffer.byteLength),
};

onmessage = async ({ data: { id, call, args } }) => {
  const start = performance.now();
  try {
    const value = await calls[call](args ?? {}, (progress) => postMessage({ id, progress }));
    postMessage({ id, value, ms: performance.now() - start });
  } catch (e) {
    postMessage({ id, error: String(e?.message ?? e) });
  }
};
