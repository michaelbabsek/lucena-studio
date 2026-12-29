#!/usr/bin/env node
// Puts the page online at Cloudflare: small files as assets of a Worker, large ones in R2. See docs/development/hosting.md.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { legalPages } from "./legal.mjs";
import { TYPES, headers, settings, shown } from "./site.mjs";

const HELP = `Usage: cloudflare.mjs [--login | --local | --deploy] [--name NAME] [--port N]

Without an option, only puts the files together in .data/cloudflare.
  --login      connects this computer with your account at Cloudflare, once
  --local      tries the result out on this computer, nothing is uploaded
  --deploy     uploads and publishes it
  --name NAME  name of the Worker, the first part of the address (default lucena)
  --port N     port for --local (default 8787)
`;

const MiB = 1024 * 1024;
/** Cloudflare takes files up to 25 MiB as assets, and wrangler up to 300 MiB for R2. */
export const LIMITS = { asset: 24 * MiB, part: 100 * MiB };
const BUCKET = "lucena-data";

const list = (folder, inner = "") =>
  readdirSync(join(folder, inner), { withFileTypes: true }).flatMap((entry) => {
    const path = inner ? `${inner}/${entry.name}` : entry.name;
    // In a folder from Nix the entries are links.
    return statSync(join(folder, path)).isDirectory() ? list(folder, path) : [path];
  });

/** Cuts a file into parts named after their content, so that unchanged ones are never uploaded again. */
function cut(file, size, folder, length) {
  const whole = createHash("sha256");
  const parts = [];
  const source = openSync(file, "r");
  try {
    for (let at = 0; at < size; at += length) {
      const piece = Buffer.alloc(Math.min(length, size - at));
      for (let done = 0; done < piece.length; ) {
        const read = readSync(source, piece, done, piece.length - done, at + done);
        if (!read) throw new Error(`${file} became shorter`);
        done += read;
      }
      whole.update(piece);
      const key = createHash("sha256").update(piece).digest("hex");
      if (!existsSync(join(folder, key)) || statSync(join(folder, key)).size !== piece.length) writeFileSync(join(folder, key), piece);
      parts.push(key);
    }
  } finally {
    closeSync(source);
  }
  return { parts, etag: `"${whole.digest("base64url").slice(0, 22)}"` };
}

/** Writes everything that Cloudflare gets into `target` and returns the names of the parts for R2. */
export function prepare({ web, data, target, config, commit, name = "lucena", limits = LIMITS }) {
  const assets = join(target, "assets");
  const pieces = join(target, "parts");
  rmSync(assets, { recursive: true, force: true });
  for (const folder of [assets, pieces]) mkdirSync(folder, { recursive: true });
  const files = {};
  const add = (folder, path, address) => {
    const file = join(folder, path);
    const { size } = statSync(file);
    if (size <= limits.asset) {
      const copy = join(assets, address);
      mkdirSync(dirname(copy), { recursive: true });
      copyFileSync(file, copy);
      return;
    }
    const type = TYPES[extname(path)] ?? "application/octet-stream";
    files[`/${address.split("/").map(encodeURIComponent).join("/")}`] = { type, size, ...cut(file, size, pieces, limits.part), forever: address.startsWith("assets/") };
  };
  for (const path of list(web)) add(web, path, path);
  for (const path of ["engines.json", ...["networks", "openings", "references"].flatMap((top) => list(data, top))]) add(data, path, `data/${path}`);
  writeFileSync(join(assets, "config.json"), JSON.stringify(shown(config)));
  for (const [path, page] of legalPages(config, commit)) {
    mkdirSync(dirname(join(assets, path)), { recursive: true });
    writeFileSync(join(assets, path), page);
  }

  // For friends, not for search engines.
  const fixed = { ...headers(config), "X-Robots-Tag": "noindex" };
  const rules = [["/*", fixed], ["/assets/*", { "Cache-Control": "public, max-age=31536000, immutable" }]];
  writeFileSync(join(assets, "_headers"), rules.map(([path, all]) => `${path}\n${Object.entries(all).map(([key, value]) => `  ${key}: ${value}\n`).join("")}`).join("\n"));

  writeFileSync(join(target, "files.mjs"), `export const files = ${JSON.stringify(files, null, 2)};\nexport const fixed = ${JSON.stringify(fixed, null, 2)};\n`);
  rmSync(join(target, "worker.mjs"), { force: true });
  copyFileSync(join(dirname(fileURLToPath(import.meta.url)), "cloudflare-worker.mjs"), join(target, "worker.mjs"));
  const wrangler = {
    name,
    main: "worker.mjs",
    compatibility_date: "2026-11-01",
    workers_dev: true,
    preview_urls: false,
    send_metrics: false,
    assets: { directory: "assets", binding: "ASSETS", html_handling: "none", not_found_handling: "none" },
    r2_buckets: [{ binding: "DATA", bucket_name: BUCKET }],
  };
  writeFileSync(join(target, "wrangler.json"), JSON.stringify(wrangler, null, 2));

  const needed = [...new Set(Object.values(files).flatMap(({ parts }) => parts))];
  for (const old of readdirSync(pieces)) if (!needed.includes(old)) rmSync(join(pieces, old));
  return needed;
}

function stop(message) {
  console.error(`cloudflare: ${message}`);
  process.exit(1);
}

/** The commit that the page says its source is. Others can only read it if everything is committed and pushed. */
function version(strict) {
  const git = (...args) => spawnSync("git", args, { encoding: "utf8" }).stdout?.trim();
  const commit = git("rev-parse", "HEAD");
  if (!strict) return commit;
  if (!commit || git("status", "--porcelain")) stop("commit everything first: the licences ask for the source of exactly the version that is online");
  if (!git("branch", "--remotes", "--contains", commit)) stop("push the commit first: the licences ask for the source of exactly the version that is online");
  return commit;
}

function main() {
  const { values } = parseArgs({
    options: { login: { type: "boolean" }, local: { type: "boolean" }, deploy: { type: "boolean" }, name: { type: "string", default: "lucena" }, port: { type: "string", default: "8787" }, help: { type: "boolean", short: "h" } },
  });
  if (values.help) return void process.stdout.write(HELP);
  if ([values.login, values.local, values.deploy].filter(Boolean).length > 1) stop("choose one of --login, --local and --deploy");
  if (!/^[a-z0-9]([a-z0-9-]{0,52}[a-z0-9])?$/.test(values.name)) stop("a name has small letters, digits and hyphens");
  if (!/^\d+$/.test(values.port)) stop("--port needs a number");
  // The program built by Nix is not in the project folder.
  if (!existsSync("data/sources.json")) stop("run this in the project folder");
  const target = resolve(".data/cloudflare");
  mkdirSync(target, { recursive: true });
  const run = (...args) => {
    const { error, status } = spawnSync("wrangler", args, { cwd: target, stdio: "inherit", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
    if (error?.code === "ENOENT") stop("wrangler is missing. See https://developers.cloudflare.com/workers/wrangler/install-and-update/");
    if (error) throw error;
    return status === 0;
  };
  if (values.login) return void (run("login") || (process.exitCode = 1));

  const web = process.env.LUCENA_WEB_DIR || resolve(".data/resources/web");
  const data = process.env.LUCENA_SITE_DATA || resolve(".data/resources");
  if (!existsSync(join(web, "index.html"))) stop(`there is no built page in ${web}. Run scripts/setup.sh first`);
  if (!existsSync(join(data, "references/index.json"))) stop(`there are no databases in ${data}. Run scripts/setup.sh first`);

  const config = settings();
  const commit = config.legal && version(values.deploy);
  const needed = prepare({ web, data, target, config, commit, name: values.name });
  // Whoever gets the page gets the terms with it.
  for (const [file, address] of [["LICENSE", "LICENSE.txt"], ["web/src/engines/maia3/LICENSE", "AGPL.txt"], ["THIRD_PARTY.md", "THIRD_PARTY.txt"]]) copyFileSync(file, join(target, "assets", address));
  console.log(`${needed.length} parts for R2 and ${list(join(target, "assets")).length} small files are in ${target}`);
  console.log(config.legal ? "Legal pages: in legal/" : "Legal pages: none, see docs/development/legal.md");
  console.log(config.supabase ? `Accounts: ${config.supabase.url} (${(config.supabase.providers ?? ["email"]).join(", ")})` : "Accounts: none");
  if (!values.local && !values.deploy) return;

  const where = values.local ? "--local" : "--remote";
  // What is there already, for each place.
  const note = join(target, values.local ? "local.json" : "uploaded.json");
  const there = new Set(existsSync(note) ? JSON.parse(readFileSync(note, "utf8")) : []);
  if (values.deploy && !there.size && !run("r2", "bucket", "info", BUCKET) && !run("r2", "bucket", "create", BUCKET)) stop("there is no place for the large files. Is R2 switched on in your account?");
  for (const [i, key] of needed.entries()) {
    if (there.has(key)) continue;
    console.log(`Part ${i + 1} of ${needed.length}`);
    if (!run("r2", "object", "put", `${BUCKET}/${key}`, "--file", join("parts", key), "--content-type", "application/octet-stream", where)) stop("the upload failed. Start it again, it goes on where it stopped");
    there.add(key);
    writeFileSync(note, JSON.stringify([...there]));
  }
  if (!run(...(values.local ? ["dev", "--port", values.port, "--ip", "127.0.0.1"] : ["deploy"]))) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    stop(error.message);
  }
}
