// Tests of the local host. Run them with `node --test scripts/site.test.mjs`.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { legalPages } from "./legal.mjs";
import { headers, host, settings, shown } from "./site.mjs";

const dir = mkdtempSync(join(tmpdir(), "lucena-site-"));
const [web, data] = [join(dir, "web"), join(dir, "data")];
const config = { supabase: { url: "https://abc.supabase.co", key: "sb_publishable_1" } };
let server;

before(async () => {
  for (const folder of [join(web, "assets"), join(data, "references")]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(web, "index.html"), "<title>Lucena Studio</title>");
  writeFileSync(join(web, "assets/a-1.wasm"), "wasm");
  writeFileSync(join(data, "engines.json"), "[]");
  writeFileSync(join(data, "references/x.sqlite"), "0123456789");
  writeFileSync(join(dir, "secret"), "secret");
  server = createServer(host({ web, data, config, fixed: headers(config) }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true });
});

/** Not `fetch`: that tidies paths up and sets the host itself. */
function ask(path, options = {}) {
  return new Promise((resolve, reject) => {
    const question = request({ port: server.address().port, host: "127.0.0.1", path, agent: false, ...options }, async (response) => {
      let body = "";
      for await (const chunk of response) body += chunk;
      resolve({ status: response.statusCode, headers: response.headers, body });
    });
    question.on("error", reject).end();
  });
}

test("pages, files and missing files", async () => {
  for (const path of ["/", "/index.html", "/some/page?x=1"]) {
    const page = await ask(path);
    assert.equal(page.status, 200);
    assert.match(page.body, /Lucena/);
    assert.equal(page.headers["cache-control"], "no-cache");
    assert.equal(page.headers["cross-origin-embedder-policy"], "require-corp");
  }
  const wasm = await ask("/assets/a-1.wasm");
  assert.equal(wasm.headers["content-type"], "application/wasm");
  assert.match(wasm.headers["cache-control"], /immutable/);
  for (const path of ["/assets/none", "/data/none", "/data/", "/data", "/none.js"]) {
    const missing = await ask(path);
    assert.equal(missing.status, 404, path);
    assert.equal(missing.headers["cache-control"], "no-cache");
  }
  assert.equal((await ask("/", { method: "POST" })).status, 405);
});

test("nothing outside the folders", async () => {
  for (const path of ["/../secret", "/data/../../secret", "/data/%2e%2e/secret", "/data/..%2fsecret", "/assets/..%5csecret", "/%00", "/%", "/.env"]) {
    const { status, body } = await ask(path);
    assert.equal(status, 404, path);
    assert.doesNotMatch(body, /secret/);
  }
});

test("only the page itself may ask", async () => {
  const { port } = server.address();
  assert.equal((await ask("/", { headers: { host: "evil.example" } })).status, 403);
  assert.equal((await ask("/", { headers: { host: `localhost:${port}` } })).status, 200);
  assert.equal((await ask("/", { headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await ask("/", { headers: { origin: `http://127.0.0.1:${port}` } })).status, 200);
});

test("parts, known versions and HEAD", async () => {
  const path = "/data/references/x.sqlite";
  const part = async (range, more) => {
    const { status, body, headers: given } = await ask(path, { headers: { range, ...more } });
    return [status, body, given["content-range"], given["content-length"]];
  };
  assert.deepEqual(await part("bytes=2-4"), [206, "234", "bytes 2-4/10", "3"]);
  assert.deepEqual(await part("bytes=7-"), [206, "789", "bytes 7-9/10", "3"]);
  assert.deepEqual(await part("bytes=-2"), [206, "89", "bytes 8-9/10", "2"]);
  assert.deepEqual(await part("bytes=0-99"), [206, "0123456789", "bytes 0-9/10", "10"]);
  assert.equal((await part("bytes=10-"))[0], 416);
  assert.equal((await part("bytes=-0"))[0], 416);
  assert.equal((await part("bytes=0-1,3-4"))[0], 200);
  assert.equal((await part("bytes=2-4", { "if-range": '"old"' }))[0], 200);

  const head = await ask(path, { method: "HEAD" });
  assert.deepEqual([head.status, head.body, head.headers["content-length"]], [200, "", "10"]);
  const { etag } = head.headers;
  const known = await ask(path, { headers: { "if-none-match": `"x", ${etag}` } });
  assert.deepEqual([known.status, known.body, known.headers.etag], [304, "", etag]);
  writeFileSync(join(data, "references/x.sqlite"), "0123456789+");
  assert.equal((await ask(path, { headers: { "if-none-match": etag } })).status, 200);
});

// What the developer has in .env must not matter here.
const NOBODY = Object.fromEntries(["NAME", "ADDRESS", "EMAIL", "SOURCE", "PHONE", "VAT", "BUSINESS_ID"].map((name) => [`LUCENA_LEGAL_${name}`, ""]));

test("the settings for Supabase", async () => {
  assert.deepEqual(JSON.parse((await ask("/config.json")).body), config);
  assert.match(headers(config)["Content-Security-Policy"], /connect-src [^;]* https:\/\/abc\.supabase\.co wss:\/\/abc\.supabase\.co;/);
  assert.doesNotMatch(headers({})["Content-Security-Policy"], /supabase|script-src[^;]*unsafe-inline/);
  const read = (url, key) => settings({ ...NOBODY, LUCENA_SUPABASE_URL: url, LUCENA_SUPABASE_KEY: key, LUCENA_SUPABASE_PROVIDERS: "" });
  assert.deepEqual(read("", ""), {});
  assert.deepEqual(read(config.supabase.url, config.supabase.key), config);
  const more = (names) => settings({ ...NOBODY, LUCENA_SUPABASE_URL: config.supabase.url, LUCENA_SUPABASE_KEY: "k", LUCENA_SUPABASE_PROVIDERS: names }).supabase.providers;
  assert.deepEqual(more("google, custom:lichess"), ["google", "custom:lichess"]);
  assert.deepEqual(more("email,google"), ["email", "google"]);
  assert.equal(more(""), undefined);
  assert.throws(() => more("google,github"), /github is not one of/);
  assert.throws(() => read("https://abc.supabase.co", ""), /belong together/);
  assert.throws(() => read("abc", "key"), /web address/);
  assert.throws(() => read("https://abc.supabase.co", "sb_secret_1"), /secret key/);
  const token = `x.${Buffer.from('{"role":"service_role"}').toString("base64url")}.y`;
  assert.throws(() => read("https://abc.supabase.co", token), /secret key/);
});

test("a second start names the running one", async () => {
  const start = (port) =>
    new Promise((resolve) => {
      const env = { ...process.env, LUCENA_WEB_DIR: web, LUCENA_SITE_DATA: data, ...NOBODY, LUCENA_SUPABASE_URL: "", LUCENA_SUPABASE_KEY: "", LUCENA_SUPABASE_PROVIDERS: "" };
      const program = spawn(process.execPath, [join(import.meta.dirname, "serve.mjs"), "--port", String(port)], { env });
      let out = "";
      const hear = (chunk) => {
        out += chunk;
        if (out.includes("is running")) program.kill();
      };
      program.stdout.on("data", hear);
      program.stderr.on("data", hear);
      program.on("close", (code) => resolve({ code, out }));
    });
  assert.match((await start(0)).out, /^Lucena Studio is running: http:\/\/127\.0\.0\.1:\d+\n$/);
  const { port } = server.address();
  assert.deepEqual(await start(port), { code: 1, out: `Lucena Studio is already running: http://127.0.0.1:${port}\n` });
  const other = createServer((_, response) => response.end("something else"));
  await new Promise((resolve) => other.listen(0, "127.0.0.1", resolve));
  assert.match((await start(other.address().port)).out, /used by another program/);
  other.close();
});

test("legal pages only with an operator, whose details are not in config.json", async () => {
  const who = { LUCENA_LEGAL_NAME: "Falk <Brenner>", LUCENA_LEGAL_ADDRESS: "Musterweg 1, 12345 Musterstadt", LUCENA_LEGAL_EMAIL: "falk@example.org", LUCENA_LEGAL_SOURCE: "https://example.org/lucena" };
  const none = { ...NOBODY, LUCENA_SUPABASE_URL: "", LUCENA_SUPABASE_KEY: "" };
  const config = settings({ ...none, ...who });
  assert.deepEqual(shown(config), { legal: true });
  assert.deepEqual(legalPages({}), []);
  assert.throws(() => settings({ ...none, ...who, LUCENA_LEGAL_EMAIL: "" }), /also need LUCENA_LEGAL_EMAIL/);
  assert.match(new Map(legalPages(settings({ ...none, ...who, LUCENA_LEGAL_BUSINESS_ID: "DE1-00001" }))).get("legal/de/imprint.html"), /Wirtschafts-Identifikationsnummer: DE1-00001/);
  assert.throws(() => settings({ ...none, ...who, LUCENA_LEGAL_SOURCE: "http://x" }), /https/);
  const pages = new Map(legalPages(config, "abc123"));
  assert.equal(pages.size, 8);
  assert.match(pages.get("legal/de/imprint.html"), /Falk &lt;Brenner&gt;<br>Musterweg 1<br>12345 Musterstadt/);
  assert.match(pages.get("legal/en/licences.html"), /https:\/\/example\.org\/lucena\/tree\/abc123/);
  assert.doesNotMatch(pages.get("legal/de/privacy.html"), /Supabase/);
  assert.match(new Map(legalPages({ ...config, supabase: {} })).get("legal/de/privacy.html"), /Supabase/);
  for (const page of pages.values()) assert.doesNotMatch(page, /undefined|\[object|>false</);
});
