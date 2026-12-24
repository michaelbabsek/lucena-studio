// Downloads the data of data/sources.json, checks the hashes and prepares .data/resources, like nix/data.nix does.
// usage: node scripts/data.mjs [--minimal]
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, delimiter, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createZstdDecompress } from "node:zlib";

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
  const core = join(root, "server/core/src");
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
    join(root, "server/target/release/lucena-index"),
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

/** The path as found, not the target of a link: package managers move that with every update. */
function program(name) {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    const file = join(dir, name);
    if (dir && existsSync(file)) return file;
  }
  return undefined;
}

/** What an engine calls itself, for example "Stockfish 19". */
function nameOf(command) {
  const { stdout } = spawnSync(command, { input: "uci\nquit\n", encoding: "utf8", timeout: 20_000 });
  return /^id name (.+)$/m.exec(stdout ?? "")?.[1].trim();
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

const stockfish = program("stockfish");
const lc0 = minimal ? undefined : program("lc0");
const built = join(root, "server/target/release/maia3-uci");
const maia3 = !minimal && existsSync(built) ? built : undefined;
const places = {
  "{stockfish}": stockfish,
  "{lc0}": lc0,
  "{maia3}": maia3,
  "{networks}": "{dir}/networks",
  "{stockfishName}": stockfish && (nameOf(stockfish) ?? "Stockfish"),
  "{lc0Name}": lc0 && (nameOf(lc0) ?? "Lc0"),
};
const fill = (text) => Object.entries(places).reduce((t, [from, to]) => t.replaceAll(from, to ?? from), text);
const engines = JSON.parse(await readFile(join(root, "data/engines.json"), "utf8"))
  .filter((engine) => places[engine.command])
  .map((engine) => ({ ...engine, name: fill(engine.name), command: fill(engine.command), ...(engine.args && { args: engine.args.map(fill) }) }));
// Only the networks of the engines that are there.
const used = JSON.stringify(engines);
await folder("networks", sources.networks.filter(({ url }) => used.includes(`/${basename(url)}"`)));
await writeFile(join(resources, "engines.json"), `${JSON.stringify(engines, null, 2)}\n`);
console.log(`  engines: ${engines.map((e) => e.name).join(", ") || "none"}`);

if (!minimal) {
  await mkdir(join(resources, "references"), { recursive: true });
  for (const entry of sources.references) await reference(entry);
}
