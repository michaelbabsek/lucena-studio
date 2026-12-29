#!/usr/bin/env node
// The local file host of Lucena Studio. It hands out the built page and its data, everything else happens in the browser.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { headers, host, settings } from "./site.mjs";

const HELP = `Lucena Studio

Usage:
  lucena-studio [--port N] [--open]

Options:
  --port N    port on 127.0.0.1 (default 7327, 0 picks a free one)
  --open      open the app in the default browser; if it already runs on
              this port, open the running one

Your games are in the browser, separately for each port.

Environment:
  LUCENA_WEB_DIR       folder with the built page
  LUCENA_SITE_DATA     folder with engines.json, networks, openings and references
  LUCENA_SUPABASE_URL  address and public key of a Supabase project for the
  LUCENA_SUPABASE_KEY  synchronisation; also read from .env in the project folder
  LUCENA_SUPABASE_PROVIDERS  ways to sign in, with commas between them: email, google,
                       apple, custom:lichess, custom:chesscom (default email)
`;

function stop(message) {
  console.error(`lucena-studio: ${message}`);
  process.exit(1);
}

function options() {
  try {
    const known = { port: { type: "string", default: "7327" }, open: { type: "boolean" }, help: { type: "boolean", short: "h" } };
    const { values } = parseArgs({ options: known });
    const port = Number(values.port);
    if (!/^\d+$/.test(values.port) || port > 65535) stop("--port needs a number up to 65535");
    return { ...values, port };
  } catch (error) {
    return stop(error.message);
  }
}

function openBrowser(url) {
  const program = process.platform === "darwin" ? "/usr/bin/open" : "xdg-open";
  spawn(program, [url], { stdio: "ignore", detached: true })
    .on("error", (error) => console.error(`lucena-studio: could not open the browser: ${error.message}`))
    .unref();
}

/** Whether this program is what answers there. */
async function running(url) {
  try {
    const get = (path) => fetch(url + path, { signal: AbortSignal.timeout(2000) });
    const [page, config] = await Promise.all([get("/"), get("/config.json")]);
    return (await page.text()).includes("<title>Lucena Studio</title>") && typeof (await config.json()) === "object";
  } catch {
    return false;
  }
}

const { port, open, help } = options();
if (help) {
  process.stdout.write(HELP);
  process.exit(0);
}

const resources = join(dirname(dirname(fileURLToPath(import.meta.url))), ".data/resources");
const web = process.env.LUCENA_WEB_DIR || join(resources, "web");
const data = process.env.LUCENA_SITE_DATA || resources;
if (!existsSync(join(web, "index.html"))) stop(`there is no built page in ${web}. Run scripts/setup.sh first`);
if (!existsSync(join(data, "engines.json"))) stop(`there is no engines.json in ${data}. Run scripts/setup.sh first`);

let config;
try {
  config = settings();
} catch (error) {
  stop(error.message);
}

const server = createServer(host({ web, data, config, fixed: headers(config) }));
server.on("error", async (error) => {
  const url = `http://127.0.0.1:${port}`;
  if (error.code !== "EADDRINUSE") return stop(error.message);
  if (!(await running(url))) return stop(`port ${port} is used by another program. Try --port`);
  console.log(`Lucena Studio is already running: ${url}`);
  if (open) openBrowser(url);
  else process.exitCode = 1;
});
// This computer only: there is no login here.
server.listen(port, "127.0.0.1", () => {
  const url = `http://127.0.0.1:${server.address().port}`;
  console.log(`Lucena Studio is running: ${url}`);
  if (open) openBrowser(url);
});
