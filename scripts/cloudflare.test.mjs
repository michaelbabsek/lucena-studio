import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { prepare } from "./cloudflare.mjs";

const dir = mkdtempSync(join(tmpdir(), "lucena-cloudflare-"));
const [web, data, target] = ["web", "data", "target"].map((name) => join(dir, name));
const config = { supabase: { url: "https://abc.supabase.co", key: "sb_publishable_1", providers: ["google"] } };
let worker;
let parts;

before(async () => {
  for (const folder of [join(web, "assets"), ...["networks", "openings", "references"].map((top) => join(data, top))]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(web, "index.html"), "page");
  writeFileSync(join(web, "assets/big-1.wasm"), "0123456789abc");
  writeFileSync(join(data, "engines.json"), "[]");
  writeFileSync(join(data, "references/x.sqlite"), "0123456789");
  writeFileSync(join(data, "secret"), "secret");
  parts = prepare({ web, data, target, config, limits: { asset: 9, part: 4 } });
  // Only Cloudflare has this one.
  globalThis.FixedLengthStream = class extends TransformStream {
    constructor() {
      super();
    }
  };
  worker = (await import(pathToFileURL(join(target, "worker.mjs")).href)).default;
});
after(() => rmSync(dir, { recursive: true }));

async function ask(path, options, missing = []) {
  const waiting = [];
  const env = {
    ASSETS: { fetch: async (request) => new Response(`asset ${new URL(request.url).pathname}`) },
    DATA: { get: async (key) => (missing.includes(key) ? null : { body: new Blob([readFileSync(join(target, "parts", key))]).stream() }) },
  };
  const response = await worker.fetch(new Request(`https://lucena.example${path}`, options), env, { waitUntil: (work) => waiting.push(work) });
  const body = await response.text().catch(() => "cut off");
  await Promise.all(waiting);
  return { status: response.status, headers: response.headers, body };
}

test("large files are put together again", async () => {
  const { status, headers, body } = await ask("/data/references/x.sqlite");
  assert.deepEqual([status, body, headers.get("content-length")], [200, "0123456789", "10"]);
  assert.match(headers.get("cache-control"), /no-cache/);
  assert.equal(headers.get("cross-origin-embedder-policy"), "require-corp");
  const wasm = await ask("/assets/big-1.wasm");
  assert.deepEqual([wasm.body, wasm.headers.get("content-type")], ["0123456789abc", "application/wasm"]);
  assert.match(wasm.headers.get("cache-control"), /immutable/);
  // The first two parts of both are the same and are uploaded once.
  assert.equal(parts.length, 5);
});

test("known versions, HEAD and missing parts", async () => {
  const head = await ask("/data/references/x.sqlite", { method: "HEAD" });
  assert.deepEqual([head.body, head.headers.get("content-length")], ["", "10"]);
  const etag = head.headers.get("etag");
  assert.equal((await ask("/data/references/x.sqlite", { headers: { "if-none-match": `W/${etag}` } })).status, 304);
  const { files } = await import(pathToFileURL(join(target, "files.mjs")).href);
  const keys = files["/data/references/x.sqlite"].parts;
  assert.equal((await ask("/data/references/x.sqlite", {}, [keys[0]])).status, 503);
  assert.equal((await ask("/data/references/x.sqlite", {}, [keys[2]])).body, "cut off");
});

test("addresses of the app get the page, missing files do not", async () => {
  for (const path of ["/", "/somewhere"]) assert.equal((await ask(path)).body, "asset /index.html");
  for (const path of ["/assets/old-1.js", "/data/secret", "/data/x", "/x.png", "/constructor.js"]) assert.equal((await ask(path)).status, 404);
  assert.equal((await ask("/", { method: "POST" })).status, 405);
});

test("only files of the page are published", () => {
  assert.throws(() => readFileSync(join(target, "assets/data/secret")));
  assert.deepEqual(JSON.parse(readFileSync(join(target, "assets/config.json"), "utf8")), config);
  const rules = readFileSync(join(target, "assets/_headers"), "utf8");
  assert.match(rules, /^\/\*\n(  .+\n)*  Cross-Origin-Opener-Policy: same-origin\n/);
  assert.ok(rules.split("\n").every((line) => line.length < 2000));
});
