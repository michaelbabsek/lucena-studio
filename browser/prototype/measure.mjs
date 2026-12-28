// Compares the storage in the browser with the server: the same answers, and how long they take.
// Usage: node browser/prototype/measure.mjs PROTOTYPE_URL SERVER_URL [chromium|webkit|firefox]
// The server has to run on a data folder of its own: games are added to it.
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const playwright = createRequire(new URL("../../web/package.json", import.meta.url))("@playwright/test");
const [page_, server, name = "chromium"] = process.argv.slice(2);
const headers = { origin: server, "content-type": "application/json" };
const api = async (path, init) => {
  const r = await fetch(`${server}/api${path}`, { headers, ...init });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r;
};

const profile = mkdtempSync(join(tmpdir(), "lucena-prototype-"));
const start = () => playwright[name].launchPersistentContext(profile, name === "chromium" ? { channel: "chromium" } : {});
let context = await start();
try {
  let page = await context.newPage();
  page.on("console", (m) => m.type() === "error" && console.log("console:", m.text()));
  page.on("pageerror", (e) => console.log("page:", e.message));
  const ready = async () => (await page.goto(`${page_}/prototype/`), await page.waitForFunction(() => window.ask, undefined, { timeout: 5000 }), page.evaluate(() => window.ask("open").then((r) => r.ms)));
  const ask = (call, args) => page.evaluate(([c, a]) => window.ask(c, a), [call, args]);
  console.log(`${name}: opened in ${Math.round(await ready())} ms`);

  for (const id of ["broadcasts", "lichess"]) {
    const { value, ms } = await ask("reference", { id, url: `/references/${id}.sqlite` });
    console.log(`${id}: ${value} and stored in ${Math.round(ms)} ms`);
  }

  // Games of the reference database stand for the user's own.
  const pgn = await (await api("/games/export", { method: "POST", body: JSON.stringify({ source: "broadcasts", ids: Array.from({ length: 5000 }, (_, i) => i + 1) }) })).text();
  const folder = (await (await api("/collections", { method: "POST", body: JSON.stringify({ name: `Import ${Date.now()}` }) })).json()).id;
  const t = performance.now();
  const { job } = await (await api(`/import?source=mine&collection=${folder}`, { method: "POST", body: pgn })).json();
  while (!(await (await api(`/jobs/${job}`)).json()).done) await new Promise((r) => setTimeout(r, 20));
  console.log(`import of 5000 games: server ${Math.round(performance.now() - t)} ms`);
  const imported = await page.evaluate((text) => window.ask("import", { folder: "Import", file: new File([text], "x.pgn") }), pgn);
  console.log(`                      browser ${Math.round(imported.ms)} ms`, JSON.stringify(imported.value));

  // Whoever starts with this name is in both; the ids of the games differ, so they are left out for "mine".
  const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const fens = [START, "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2", "r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3", "rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 0 6", "8/8/8/4k3/8/8/4P3/4K3 w - - 0 1"];
  const filters = [{}, { minElo: 2400 }, { player: "Carlsen" }, { result: "1-0", from: "2026.06.01" }, { eco: "B9" }, { speeds: ["blitz"] }];
  const strip = (answer, source) => (source === "mine" ? { ...answer, games: answer.games.map(({ id: _, collection: __, ...g }) => g) } : answer);
  let different = 0;
  const times = [];
  const compare = async (source) => {
    for (const fen of fens)
      for (const filter of filters) {
        const begin = performance.now();
        const own = source === "mine" ? { ...filter, collection: folder } : filter;
        const expected = await (await api(`/explorer?${new URLSearchParams({ source, fen, filter: JSON.stringify(own) })}`)).json();
        const there = performance.now() - begin;
        const { value, ms } = await ask("explorer", { source, fen, filter });
        times.push({ source, fen: fens.indexOf(fen), filter: JSON.stringify(filter), total: value.total, server: +there.toFixed(1), browser: +ms.toFixed(1) });
        if (!isDeepStrictEqual(strip(value, source), strip(expected, source))) {
          different++;
          console.log("DIFFERENT", source, fen, filter, value.total, expected.total);
        }
      }
  };
  for (const source of ["broadcasts", "lichess", "mine"]) await compare(source);
  // The next run needs to import them again.
  await api(`/collections/${folder}`, { method: "DELETE" });
  const sorted = times.map((x) => x.browser).sort((a, b) => a - b);
  console.log(`${times.length} questions, ${different} different answers; browser: median ${sorted[sorted.length >> 1]} ms, longest ${sorted.at(-1)} ms`);
  console.table(times.sort((a, b) => b.browser - a.browser).slice(0, 8));
  console.log(`memory of the storage: ${Math.round((await ask("memory")).value / 1e6)} MB`);

  // Everything has to be there after the browser was closed.
  await context.close();
  context = await start();
  page = await context.newPage();
  console.log(`opened again in ${Math.round(await ready())} ms`);
  const kept = [];
  for (const source of ["broadcasts", "lichess"]) kept.push((await ask("reference", { id: source, url: "/none" })).value);
  for (const source of ["broadcasts", "lichess", "mine"]) kept.push((await ask("explorer", { source, fen: START })).value.total);
  console.log("after closing the browser:", kept.join(", "));

  // A second page at the same time.
  const second = await context.newPage();
  await second.goto(`${page_}/prototype/`);
  await second.waitForFunction(() => window.ask, undefined, { timeout: 5000 });
  console.log("second page:", await second.evaluate(() => Promise.race([window.ask("open").then(() => "opens"), new Promise((r) => setTimeout(r, 5000, "waits"))]).catch((e) => e.message)));
} finally {
  await context.close();
  rmSync(profile, { recursive: true, force: true });
}
