// Writes the list of the reference databases, references/index.json, for the files in a folder.
// usage: node scripts/references.mjs FOLDER     (the names and their order come from data/sources.json)
import { createHash } from "node:crypto";
import { createReadStream, existsSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";

export async function writeIndex(folder) {
  const sources = JSON.parse(await readFile(join(import.meta.dirname, "../data/sources.json"), "utf8"));
  const list = [];
  for (const { id, name } of sources.references) {
    const file = join(folder, `${id}.sqlite`);
    if (!existsSync(file)) continue;
    // `immutable`: SQLite must not look for or leave other files beside it.
    const database = new DatabaseSync(`${pathToFileURL(file)}?immutable=1`, { readOnly: true });
    const { games } = database.prepare("SELECT count(*) AS games FROM game").get();
    database.close();
    const hash = createHash("sha256");
    await pipeline(createReadStream(file), hash);
    list.push({ id, name, games, size: statSync(file).size, version: hash.digest("hex").slice(0, 16) });
  }
  writeFileSync(join(folder, "index.json"), `${JSON.stringify(list, null, 2)}\n`);
}

if (import.meta.main) {
  await writeIndex(process.argv[2]);
}
