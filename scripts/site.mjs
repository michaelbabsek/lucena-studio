// What every host of the page has to do: the local one (scripts/serve.mjs), Vite (web/vite.config.ts) and later any
// other file host. Only files are handed out, nothing is calculated here.
import { createReadStream, existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, extname, join } from "node:path";
import { pipeline } from "node:stream";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { legalPages, operator } from "./legal.mjs";

const project = dirname(dirname(fileURLToPath(import.meta.url)));

export const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".tsv": "text/tab-separated-values; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

/** Ways to sign in that the page knows. Each but "email" has to be set up in Supabase first. */
const PROVIDERS = ["email", "google", "apple", "custom:lichess", "custom:chesscom"];

/**
 * The address and public key of Supabase, and who runs an installation that is open to others, from the environment or the
 * file `.env` of the project. All of it is optional.
 */
export function settings(environment = process.env) {
  // The program built by Nix is not in the project folder. There the file counts if it is started in that folder.
  const folders = [project, process.cwd()].filter((dir) => existsSync(join(dir, "data/sources.json")));
  const file = folders.map((dir) => join(dir, ".env")).find((path) => existsSync(path));
  const values = { ...(file && parseEnv(readFileSync(file, "utf8"))), ...environment };
  const [url, key] = [values.LUCENA_SUPABASE_URL?.trim(), values.LUCENA_SUPABASE_KEY?.trim()];
  const legal = operator(values);
  const rest = legal ? { legal } : {};
  if (!url && !key) return rest;
  if (!url || !key) throw new Error("LUCENA_SUPABASE_URL and LUCENA_SUPABASE_KEY belong together, one of them is missing");
  if (!["http:", "https:"].includes(URL.parse(url)?.protocol)) throw new Error("LUCENA_SUPABASE_URL is not a web address");
  if (secret(key)) throw new Error("LUCENA_SUPABASE_KEY is a secret key. The page needs the public one (anon or publishable)");
  const providers = (values.LUCENA_SUPABASE_PROVIDERS ?? "").split(",").map((name) => name.trim()).filter(Boolean);
  const unknown = providers.find((name) => !PROVIDERS.includes(name));
  if (unknown) throw new Error(`LUCENA_SUPABASE_PROVIDERS: ${unknown} is not one of ${PROVIDERS.join(", ")}`);
  return { supabase: { url, key, ...(providers.length && { providers }) }, ...rest };
}

/** What the page gets to know in /config.json. The details of the operator are only in the legal pages. */
export const shown = ({ legal, ...config }) => ({ ...config, ...(legal && { legal: true }) });

/** Everybody who opens the page can read the key, so one that opens the whole database must never get there. */
function secret(key) {
  if (key.startsWith("sb_secret_")) return true;
  try {
    return JSON.parse(Buffer.from(key.split(".")[1] ?? "", "base64url").toString()).role === "service_role";
  } catch {
    return false;
  }
}

/** The headers of every answer. Only hosts for which the user starts a request are reachable. */
export function headers(config, { development = false } = {}) {
  const connect = ["'self'", "https://explorer.lichess.org", "https://lichess.org", "https://api.chess.com"];
  if (config.supabase) {
    const { origin } = new URL(config.supabase.url);
    connect.push(origin, origin.replace(/^http/, "ws"));
  }
  const policy = [
    "default-src 'self'",
    // Vite puts a script for the hot reload into the page.
    `script-src 'self' 'wasm-unsafe-eval'${development ? " 'unsafe-inline'" : ""}`,
    "worker-src 'self' blob:",
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    `connect-src ${connect.join(" ")}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ];
  return {
    "Content-Security-Policy": policy.join("; "),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    // Together they let the page use memory shared between threads, which Stockfish needs.
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
  };
}

/** The path of a request in its parts, or nothing if it could lead out of the folder. */
function parts(url) {
  try {
    const path = decodeURIComponent(url.split(/[?#]/, 1)[0]);
    const names = path.split("/").slice(1);
    const bad = (name) => name.startsWith(".") || /[\\\0]/.test(name);
    return path.startsWith("/") && !names.some(bad) ? names : undefined;
  } catch {
    return undefined;
  }
}

function look(...path) {
  const file = join(...path);
  const found = statSync(file, { throwIfNoEntry: false });
  return found?.isFile() ? { file, size: found.size, changed: found.mtimeMs } : undefined;
}

/** One part of a file as in "bytes=0-99". Anything unusual gets the whole file, which is allowed. */
function range(header, size) {
  const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(header ?? "") ?? [];
  if (first === undefined || (!first && !last)) return undefined;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  if (first && last && Number(last) < start) return undefined;
  return { start, end, possible: start < size && (first !== "" || last !== "0") };
}

/**
 * Answers one request from the folder `web` (the built page) and the folder `data` (engines.json, networks, openings,
 * references). Without `web` only what is not part of the page is answered; the result says whether it was.
 */
export function answer(request, response, { web, data, config, fixed }) {
  const names = parts(request.url ?? "");
  const [top] = names ?? [];
  const legal = top === "legal" && config.legal ? legalPages(config).find(([path]) => path === names.join("/")) : undefined;
  const own = top === "data" || !!legal || (top === "config.json" && names.length === 1);
  if (!web && !own) return false;

  for (const [name, value] of Object.entries(fixed)) response.setHeader(name, value);
  response.setHeader("Cache-Control", "no-cache");
  const head = request.method === "HEAD";
  const text = (status, body, type = "text/plain; charset=utf-8") => {
    response.writeHead(status, { "Content-Type": type, "Content-Length": Buffer.byteLength(body) });
    response.end(head ? undefined : body);
    return true;
  };

  if (request.method !== "GET" && !head) {
    response.setHeader("Allow", "GET, HEAD");
    return text(405, "only files are here");
  }
  if (!names) return text(404, "not found");
  if (own && top === "config.json") return text(200, JSON.stringify(shown(config)), TYPES[".json"]);
  if (legal) return text(200, legal[1], TYPES[".html"]);

  let found;
  if (top === "data") found = data && look(data, ...names.slice(1));
  else {
    found = look(web, ...names);
    // An address inside the app. A missing file is not one: the page in its place would only hide the mistake.
    if (!found && top !== "assets" && !extname(names.at(-1))) found = look(web, "index.html");
  }
  if (!found) return text(404, "not found");

  // Files from Nix all have the same date, but each version has a path of its own.
  const mark = `${realpathSync(found.file)}\n${found.size}\n${found.changed}`;
  const etag = `"${createHash("sha256").update(mark).digest("base64url").slice(0, 22)}"`;
  response.setHeader("ETag", etag);
  response.setHeader("Accept-Ranges", "bytes");
  if (top === "assets") response.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  const known = request.headers["if-none-match"];
  if (known && (known.trim() === "*" || known.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag))) {
    response.writeHead(304).end();
    return true;
  }

  response.setHeader("Content-Type", TYPES[extname(found.file)] ?? "application/octet-stream");
  const unchanged = [undefined, etag].includes(request.headers["if-range"]);
  const wanted = !head && unchanged ? range(request.headers.range, found.size) : undefined;
  if (wanted && !wanted.possible) {
    response.setHeader("Content-Range", `bytes */${found.size}`);
    return text(416, "this part does not exist");
  }
  if (wanted) response.setHeader("Content-Range", `bytes ${wanted.start}-${wanted.end}/${found.size}`);
  response.writeHead(wanted ? 206 : 200, { "Content-Length": wanted ? wanted.end - wanted.start + 1 : found.size });
  if (head || found.size === 0) response.end();
  // A closed page ends the stream early; that is no error.
  else pipeline(createReadStream(found.file, wanted && { start: wanted.start, end: wanted.end }), response, () => {});
  return true;
}

/** Whether a request comes from the page itself. A foreign Host means DNS rebinding, a foreign Origin another website. */
export function local(request) {
  const port = request.socket.localPort;
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const { host, origin } = request.headers;
  return hosts.includes(host) && (origin === undefined || hosts.some((own) => origin === `http://${own}`));
}

/** The whole host as a function for `http.createServer`. */
export function host(options) {
  return (request, response) => {
    try {
      if (local(request)) answer(request, response, options);
      else response.writeHead(403, { ...options.fixed, "Content-Type": "text/plain" }).end("only the local app may use this host");
    } catch (error) {
      console.error(error);
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end();
    }
  };
}
