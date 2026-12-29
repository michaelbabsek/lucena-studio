// Opens the running app in a headless browser and saves a picture, so that Claude can look at a change.
// usage: node .claude/skills/run-app/look.mjs [--url URL] [--layout NAME] [--theme light|dark] [--size 1500x900]
//          [--click TEXT]... [--only CSS] [--out FILE]
// Needs web/node_modules and PLAYWRIGHT_BROWSERS_PATH, which the development shell sets.
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const { values } = parseArgs({
  options: {
    url: { type: "string", default: `http://127.0.0.1:${process.env.LUCENA_DEV_PORT ?? 5173}` },
    layout: { type: "string" },
    theme: { type: "string", default: "light" },
    size: { type: "string", default: "1500x900" },
    click: { type: "string", multiple: true, default: [] },
    only: { type: "string" },
    out: { type: "string", default: join(root, ".data/look/app.png") },
  },
});
const [width, height] = values.size.split("x").map(Number);
if (!width || !height) throw new Error("--size needs a value like 1500x900");
if (!["127.0.0.1", "localhost"].includes(new URL(values.url).hostname)) throw new Error("only the local app can be opened");

const { chromium } = createRequire(join(root, "web/package.json"))("@playwright/test");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme: values.theme === "dark" ? "dark" : "light" });
  const problems = [];
  page.on("pageerror", (e) => problems.push(String(e)));
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  // The tour of the first start would cover the windows.
  await page.goto(values.url);
  await page.waitForFunction(() => globalThis.lucena);
  await page.evaluate(() => globalThis.lucena.backend("/settings/tour", { method: "PUT", body: '"seen"', headers: { "content-type": "application/json" } }));
  await page.reload();
  await page.locator("[data-tour=tab]").first().waitFor();
  if (values.layout) await page.getByRole("navigation").getByRole("button", { name: new RegExp(`^${RegExp.escape(values.layout)}`) }).click();
  for (const text of values.click) await page.getByRole("button", { name: text }).or(page.getByRole("menuitem", { name: text })).or(page.getByRole("option", { name: text })).first().click();
  await page.waitForTimeout(2500); // engines and databases fill the windows
  const out = resolve(values.out);
  await mkdir(dirname(out), { recursive: true });
  await (values.only ? page.locator(values.only).first() : page).screenshot({ path: out });
  console.log(out);
  console.log(problems.length ? `Errors in the browser console:\n${problems.join("\n")}` : "No errors in the browser console.");
} finally {
  await browser.close();
}
