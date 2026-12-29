// Downloads the data of data/sources.json, checks the hashes and prepares .data/resources, like nix/data.nix does.
// usage: node scripts/data.mjs [--minimal]
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createZstdDecompress } from "node:zlib";
import { writeIndex } from "./references.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const downloads = join(root, ".data/downloads");
const resources = join(root, ".data/resources");
const minimal = process.argv.includes("--minimal");
const sources = JSON.parse(await readFile(join(root, "data/sources.json"), "utf8"));

async function sha256(file) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return `sha256-${hash.digest("base64")}`;
}

/** Returns the checked file, from an earlier run if possible. */
async function download({ url, hash, name = basename(new URL(url).pathname) }) {
  const file = join(downloads, name);
  if (existsSync(file) && (await sha256(file)) === hash) return file;
  console.log(`  ${name}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`);
  const part = `${file}.part`;
  await pipeline(Readable.fromWeb(response.body), createWriteStream(part));
  const found = await sha256(part);
  if (found !== hash) {
    await rm(part);
    throw new Error(`${url} has changed: expected ${hash}, got ${found}. The file was not used.`);
  }
  await rename(part, file);
  return file;
}

/** Fills a folder of the resources with exactly these files. */
async function folder(name, files) {
  const target = join(resources, name);
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  for (const source of files) {
    const file = await download(source);
    await copyFile(file, join(target, basename(file)));
  }
}

/** Reference databases are built again only when their data, their settings or the builder change. */
async function reference(entry) {
  const core = join(root, "wasm/core/src");
  const builder = createHash("sha256");
  for (const file of (await readdir(core, { recursive: true })).filter((f) => f.endsWith(".rs")).sort()) builder.update(await readFile(join(core, file)));
  const stamp = JSON.stringify({ entry, builder: builder.digest("hex") });
  const target = join(resources, "references", `${entry.id}.sqlite`);
  const mark = join(downloads, `${entry.id}.built`);
  if (existsSync(target) && existsSync(mark) && (await readFile(mark, "utf8")) === stamp) return;

  const files = [];
  for (const source of entry.files) files.push(await download(source));
  console.log(`  building "${entry.name}"`);
  const part = `${target}.part`;
  await rm(part, { force: true });
  const index = spawn(
    join(root, "wasm/target/release/lucena-index"),
    ["--name", entry.name, "--min-elo", String(entry.minElo), "--max-ply", String(entry.maxPly), "--out", part],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  const ended = new Promise((resolve, reject) => {
    index.on("error", reject);
    index.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`lucena-index ended with code ${code}`))));
  });
  async function* games() {
    for (const file of files) {
      const text = createZstdDecompress();
      pipeline(createReadStream(file), text).catch((e) => text.destroy(e));
      yield* text;
    }
  }
  await Promise.all([ended, pipeline(games, index.stdin)]);
  await rename(part, target);
  await writeFile(mark, stamp);
}

await mkdir(downloads, { recursive: true });
await folder("openings", sources.openings);

const fonts = join(root, "web/public/fonts");
await mkdir(fonts, { recursive: true });
for (const { installAs, ...font } of sources.fonts) {
  try {
    // One of them is an uncompressed font with the name of a compressed one: browsers go by the content.
    await copyFile(await download(font), join(fonts, installAs));
  } catch (e) {
    console.warn(`  ${installAs} is left out, the app uses a system font instead (${e.message})`);
  }
}

// Without the networks only the engines that need none are left.
const engines = JSON.parse(await readFile(join(root, "data/engines.json"), "utf8")).filter(({ network }) => !minimal || !network);
const used = engines.map(({ network }) => network).filter(Boolean);
await folder("networks", sources.networks.filter(({ url }) => used.includes(basename(url))));
for (const name of used) if (!existsSync(join(resources, "networks", name))) throw new Error(`${name} is missing in data/sources.json`);
await writeFile(join(resources, "engines.json"), `${JSON.stringify(engines, null, 2)}\n`);
console.log(`  engines: ${engines.map((e) => e.name).join(", ")}`);

const references = join(resources, "references");
await mkdir(references, { recursive: true });
for (const entry of sources.references) {
  if (!entry.offered) await rm(join(references, `${entry.id}.sqlite`), { force: true });
  else if (!minimal) await reference(entry);
}
await writeIndex(references);
