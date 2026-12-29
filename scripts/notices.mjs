#!/usr/bin/env node
// Collects the licence texts of everything that is in the page into web/public/notices.txt. Run it after a change of the
// dependencies, with their packages installed. It reads only what is on this computer.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const run = (folder, command, ...args) => execFileSync(command, args, { cwd: join(root, folder), encoding: "utf8", maxBuffer: 1e9, stdio: ["ignore", "pipe", "inherit"] });
/** The GPL is in LICENSE.txt already. */
const texts = (folder) =>
  readdirSync(folder)
    .filter((name) => /^(licen[cs]e|copying|copyright|notice|unlicense)/i.test(name) && !/\.(js|ts|json)$/.test(name))
    .sort()
    .map((name) => {
      const text = readFileSync(join(folder, name), "utf8").replace(/\r/g, "").replace(/[ \t]+$/gm, "").trim();
      return /^\s*GNU (AFFERO |LESSER )?GENERAL PUBLIC LICENSE/i.test(text) ? "The text of this licence is in LICENSE.txt." : text;
    });

const npm = Object.values(JSON.parse(run("web", "pnpm", "licenses", "list", "--prod", "--json")))
  .flat()
  .map(({ name, versions, license, author, homepage, paths }) => ({ title: `${name} ${versions.join(", ")}`, license, by: author, from: homepage, texts: texts(paths[0]) }));

const about = new Map(JSON.parse(run("wasm", "cargo", "metadata", "--offline", "--locked", "--format-version", "1")).packages.map((p) => [`${p.name} v${p.version}`, p]));
const used = run("wasm", "cargo", "tree", "--offline", "--locked", "-p", "lucena", "-e", "normal", "--target", "wasm32-unknown-unknown", "--prefix", "none", "--format", "{p}");
const crates = [...new Set(used.split("\n").map((line) => line.split(" ").slice(0, 2).join(" ")))]
  .filter((id) => id && about.get(id)?.source)
  .map((id) => {
    const p = about.get(id);
    return { title: id, license: p.license, by: p.authors.join(", "), from: p.repository, texts: texts(dirname(p.manifest_path)) };
  });

const ofl = readFileSync(join(root, "scripts/OFL.txt"), "utf8").trim();
const fonts = [
  ["Inter", "Copyright (c) 2016 The Inter Project Authors (https://github.com/rsms/inter)"],
  ["Inter Tight", "Copyright 2022 The Inter Project Authors (https://github.com/rsms/inter-tight)"],
  ["JetBrains Mono", "Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono)"],
].map(([title, by]) => ({ title: `Font ${title}`, license: "OFL-1.1", by, texts: ["The text of this licence is at the end."] }));

// Many share a text word for word.
const seen = new Map();
const entry = ({ title, license, by, from, texts: all }) => {
  const own = all.map((text) => {
    if (seen.has(text) && text.length > 200) return `The same text as for ${seen.get(text)}.`;
    seen.set(text, title);
    return text;
  });
  return [`${title}\nLicence: ${license}${by ? `\nBy: ${by}` : ""}${from ? `\nFrom: ${from}` : ""}`, ...own].join("\n\n");
};
const all = [...fonts, ...[...npm, ...crates].sort((a, b) => (a.title < b.title ? -1 : 1))];
const line = `\n\n${"=".repeat(80)}\n\n`;
const head = "Licences of the libraries and fonts in Lucena Studio. Written by scripts/notices.mjs, do not edit.\nEngines, networks, pieces and data are in THIRD_PARTY.txt.";
writeFileSync(join(root, "web/public/notices.txt"), `${[head, ...all.map(entry), ofl].join(line)}\n`);
const bare = all.filter((p) => !p.texts.length).map((p) => p.title);
console.log(`${all.length} components${bare.length ? `, without a text of their own: ${bare.join(", ")}` : ""}`);
if (!existsSync(join(root, "web/public/notices.txt"))) process.exitCode = 1;
