import { beforeEach, expect, test, vi } from "vitest";
import { download } from "./download";

const URL_ = "http://localhost/data/networks/maia3-5m.pt";
const file = (length: number, value: number) => new Uint8Array(length).fill(value);

/** A server with one file, and the storage of a browser. */
let served: { data: Uint8Array<ArrayBuffer>; version: string; sent?: number } | null;
let gets = 0;
let full = false;
let stored: Map<string, Uint8Array<ArrayBuffer>>;

beforeEach(() => {
  gets = 0;
  full = false;
  stored = new Map();
  vi.stubGlobal("fetch", async (_: string, init?: RequestInit) => {
    if (!served) throw new TypeError("offline");
    const { data, version, sent = data.length } = served;
    const headers = { "content-length": String(data.length), "last-modified": version };
    if (init?.method === "HEAD") return new Response(null, { headers });
    gets++;
    const parts = [data.slice(0, sent / 2), data.slice(sent / 2, sent)];
    return new Response(new ReadableStream({ pull: (c) => (parts.length ? c.enqueue(parts.shift()) : c.close()) }), { headers });
  });
  const answer = (data: Uint8Array<ArrayBuffer>) => new Response(data, { headers: { "content-length": String(data.length) } });
  const name = (key: string | { url: string }) => (typeof key === "string" ? key : key.url);
  const cache = {
    match: async (key: string) => (stored.has(key) ? answer(stored.get(key) as Uint8Array<ArrayBuffer>) : undefined),
    put: async (key: string, response: Response) => {
      if (full) {
        await response.body?.cancel();
        throw new DOMException("full", "QuotaExceededError");
      }
      stored.set(key, new Uint8Array(await response.arrayBuffer()));
    },
    delete: async (key: string | { url: string }) => stored.delete(name(key)),
    keys: async () => [...stored.keys()].map((url) => ({ url })),
  };
  vi.stubGlobal("caches", { open: async () => cache });
  return () => vi.unstubAllGlobals();
});
const get = async (shares: number[] = []) => new Uint8Array(await download(URL_, (share) => shares.push(share)));

test("a network is downloaded once, and again when the server has another one", async () => {
  served = { data: file(100, 1), version: "a" };
  const shares: number[] = [];
  expect(await get(shares)).toEqual(file(100, 1));
  expect(shares).toEqual([0.5, 1]);
  expect(await get()).toEqual(file(100, 1));
  expect(gets).toBe(1);
  served = { data: file(100, 2), version: "b" };
  expect(await get()).toEqual(file(100, 2));
  expect([gets, stored.size]).toEqual([2, 1]);
  served = null;
  expect(await get()).toEqual(file(100, 2));
});

test("it works without room in the storage, and without storage", async () => {
  served = { data: file(100, 1), version: "a" };
  full = true;
  expect(await get()).toEqual(file(100, 1));
  vi.stubGlobal("caches", undefined);
  expect(await get()).toEqual(file(100, 1));
  expect([gets, stored.size]).toEqual([2, 0]);
});

test("half a file is an error and is not kept", async () => {
  served = { data: file(100, 1), version: "a", sent: 60 };
  await expect(get()).rejects.toThrow("cut off");
  expect(stored.size).toBe(0);
});
