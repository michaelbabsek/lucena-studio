#!/usr/bin/env node
// Copies the games of an earlier version, which had a server program, into files for "Restore a backup…" in the page.
// Only reads the old folder; that program may even be running.
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const [from, to = "lucena-data"] = process.argv.slice(2);
if (from === "-h" || from === "--help") {
  console.log("usage: node scripts/move-data.mjs [OLD FOLDER] [NEW FOLDER]\n\nWithout names it reads the usual data folder of the old program and writes to ./lucena-data.");
  process.exit(0);
}
const usual = process.platform === "darwin" ? join(homedir(), "Library/Application Support") : (process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"));
const names = process.platform === "darwin" ? ["Lucena Studio", "Lucena Trainer"] : ["lucena-studio", "lucena-trainer"];
const old = from ? resolve(from) : names.map((name) => join(usual, name)).find((dir) => existsSync(join(dir, "lucena.sqlite")));
if (!old || !existsSync(join(old, "lucena.sqlite"))) {
  console.error(`There is no lucena.sqlite in ${old ?? usual}.`);
  process.exit(1);
}

mkdirSync(to, { recursive: true });
for (const name of ["lucena.sqlite", "online.sqlite"]) {
  if (!existsSync(join(old, name))) continue;
  const target = resolve(to, name);
  if (existsSync(target)) {
    console.error(`${target} is there already. Nothing is overwritten.`);
    process.exit(1);
  }
  const db = new DatabaseSync(join(old, name), { readOnly: true });
  const { games } = db.prepare("SELECT count(*) AS games FROM game").get();
  db.prepare("VACUUM INTO ?").run(target);
  db.close();
  console.log(`${target}: ${games} games`);
}
console.log('Now open Lucena Studio, "File", "Restore a backup…", and choose these files.');
