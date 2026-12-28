// Gets a network and keeps it in the browser, so that it is downloaded only once.

const STORE = "lucena-networks";

/** The whole file in one buffer. `onShare` hears how much is there, from 0 to 1. */
export async function download(url: string, onShare: (share: number) => void): Promise<ArrayBuffer> {
  // The browser may forbid storage. Then the file is downloaded every time.
  const store = await globalThis.caches?.open(STORE).catch(() => undefined);
  const key = store && (await keyOf(url, store));
  const kept = key && (await store.match(key).catch(() => undefined));
  if (kept) {
    const file = await fill(kept, onShare).catch(() => null);
    if (file) return file;
    await store.delete(key);
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`the network could not be downloaded (${response.status})`);
  return fill(response, onShare, key ? (copy) => keep(store, url, key, copy) : undefined);
}

/** Address, size and version: a new file under the same address counts as another one. */
async function keyOf(url: string, store: Cache): Promise<string | undefined> {
  const head = await fetch(url, { method: "HEAD" }).catch(() => null);
  // Without a connection, the file from last time is good enough.
  if (!head?.ok) return (await kept(store, url).catch(() => []))[0]?.url;
  const { headers } = head;
  const version = new URLSearchParams({ size: headers.get("content-length") ?? "", version: headers.get("etag") ?? headers.get("last-modified") ?? "" });
  return `${url}?${version}`;
}

const kept = async (store: Cache, url: string) => (await store.keys()).filter((request) => new URL(request.url).pathname === new URL(url, request.url).pathname);

async function keep(store: Cache, url: string, key: string, copy: Response): Promise<void> {
  // The older file goes first, because there may not be room for both.
  await Promise.all((await kept(store, url)).map((old) => store.delete(old)));
  await store.put(key, copy);
}

/** Reads into one buffer of the final size. `keep` gets the same bytes on their way, not a second copy of the file. */
async function fill(response: Response, onShare: (share: number) => void, keep?: (copy: Response) => Promise<void>): Promise<ArrayBuffer> {
  const size = Number(response.headers.get("content-length"));
  if (!size || !response.body || response.headers.has("content-encoding")) {
    const file = await response.arrayBuffer();
    if (keep) await keep(new Response(file, { headers: { "content-length": String(file.byteLength) } })).catch(() => {});
    return file;
  }
  const file = new Uint8Array(size);
  const source = response.body.getReader();
  let at = 0;
  const next = async (): Promise<Uint8Array<ArrayBuffer> | null> => {
    const { done, value } = await source.read();
    if (done ? at !== size : at + value.length > size) throw new Error("the download of the network was cut off");
    if (done) return null;
    file.set(value, at);
    at += value.length;
    onShare(at / size);
    return value;
  };
  let failed: unknown;
  if (keep) {
    const copy = new ReadableStream<Uint8Array<ArrayBuffer>>({
      async pull(controller) {
        try {
          const part = await next();
          if (part) controller.enqueue(part);
          else controller.close();
        } catch (e) {
          failed = e;
          controller.error(e);
        }
      },
    });
    // If only the storage fails, for example because it is full, the rest is read below.
    await keep(new Response(copy, { headers: { "content-length": String(size) } })).catch(() => {});
    if (failed) throw failed;
  }
  while (at < size) await next();
  return file.buffer;
}
