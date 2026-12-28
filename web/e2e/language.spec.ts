import { readFileSync, readdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, openLayout, test } from "./app";

// A browser in German, as the machine of somebody who switches the program to English.
test.use({ locale: "de-DE" });

const read = (language: string) => {
  const folder = `src/locales/${language}`;
  return Object.assign({}, ...readdirSync(folder).map((file) => JSON.parse(readFileSync(`${folder}/${file}`, "utf8")) as object)) as Record<string, string>;
};
const [en, de] = [read("en"), read("de")];
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pattern = (text: string) => text.split(/\{\w+\}/).map(escaped).join(".*?");
/** German texts that are not English ones as well. Those of hardly more than placeholders would match everything. */
const german = Object.entries(de)
  // Every language is listed under its own name.
  .filter(([key]) => key !== "common.language")
  .filter(([, text]) => text.replace(/\{\w+\}/g, "").replace(/[^\p{L}]/gu, "").length > 2)
  .filter(([, text]) => !Object.values(en).some((other) => other.toLowerCase() === text.toLowerCase()))
  .map(([key, text]) => ({ key, match: new RegExp(`^${pattern(text)}$`, "u") }));

/** Everything that is shown or read out: texts, tooltips and labels. */
const texts = (page: Page) =>
  page.evaluate(() => {
    const out = new Set<string>([document.title, document.documentElement.lang === "en" ? "" : `lang=${document.documentElement.lang}`]);
    for (const e of document.querySelectorAll("body *")) {
      // What was announced to screen readers before was right then.
      if (e.closest("script, style, .dv-live-region, [aria-live]")) continue;
      for (const name of ["title", "aria-label", "placeholder", "aria-valuetext", "aria-description", "alt", "label"]) out.add(e.getAttribute(name) ?? "");
      for (const node of e.childNodes) if (node.nodeType === Node.TEXT_NODE) out.add(node.textContent ?? "");
      if (e.childElementCount && !e.querySelector(".dv-live-region, [aria-live]") && (e.textContent ?? "").length < 200) out.add(e.textContent ?? "");
    }
    return [...out].map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
  });

const left = new Set<string>();
async function look(page: Page, where: string) {
  for (const text of await texts(page)) {
    const found = german.find(({ match }) => match.test(text));
    if (found) left.add(`${where}: "${text}" (${found.key})`);
    else if (/[äöüß„]/i.test(text) || /^lang=/.test(text)) left.add(`${where}: "${text}"`);
    else if (/(^|[^\d.,])[+−-]?\d+,\d{1,2}(?![\d,])/.test(text) && text.length < 60) left.add(`${where}: "${text}" (decimal comma)`);
  }
}
const close = async (page: Page, window: Locator) => {
  await page.keyboard.press("Escape");
  await expect(window).toHaveCount(0);
};

test("leaves nothing in German after switching to English", async ({ app, url }) => {
  test.setTimeout(240_000);
  left.clear();
  // Every window is open in German first, so that texts which were made then would be noticed.
  for (const layout of ["analyse", "prepare", "train", "practise"]) await openLayoutDe(app, layout);
  await openLayoutDe(app, "analyse");

  for (const kind of ["players", "events", "atlas", "play", "training", "report", "levels", "pitfalls", "book"]) {
    await app.getByRole("button", { name: de["workspace.add"] }).click();
    await app.getByRole("menuitem", { name: de[`workspace.kind.${kind}`], exact: true }).click();
  }
  await app.getByRole("button", { name: de["workspace.window"], exact: true }).click();
  await app.getByRole("menuitem", { name: "English" }).click();
  await expect(app.getByRole("button", { name: "Add window" })).toBeVisible();

  const walk = async (when: string) => {
    for (const layout of ["Analyse", "Openings", "Training", "Play"]) {
      await openLayout(app, layout);
      const tabs = app.locator("[data-tour=tab]");
      for (let i = 0; i < (await tabs.count()); i++) {
        await tabs.nth(i).click();
        await app.waitForTimeout(250);
        await look(app, `${when}, ${layout}, ${(await tabs.nth(i).textContent())?.trim()}`);
      }
    }
    await openLayout(app, "Analyse");
    for (const menu of ["File", "Game", "Window", "Add window"]) {
      await app.getByRole("button", { name: menu, exact: true }).click();
      await expect(app.getByRole("menuitem").first()).toBeVisible();
      await look(app, `${when}, menu ${menu}`);
      await close(app, app.getByRole("menu"));
    }
    for (const [menu, item] of [["File", "import"], ["File", "account"], ["File", "newDatabase"], ["Game", "setup"], ["Game", "saveGame"]] as const) {
      // The focus comes back from the dialog before, which can close a menu that has just been opened.
      await expect(async () => {
        await app.getByRole("button", { name: menu, exact: true }).click({ timeout: 1000 });
        await app.getByRole("menuitem", { name: en[`workspace.${item}`] }).click({ timeout: 1000 });
        await expect(app.getByRole("dialog")).toBeVisible({ timeout: 2000 });
      }).toPass({ timeout: 15_000 });
      await look(app, `${when}, ${item}`);
      await close(app, app.getByRole("dialog"));
    }
    await app.keyboard.press("ControlOrMeta+k");
    await expect(app.getByRole("dialog")).toBeVisible();
    await look(app, `${when}, palette`);
    await close(app, app.getByRole("dialog"));
  };
  await walk("switched");
  // A layout from before, kept by its user, has the German name in the settings.
  await expect.poll(async () => (await (await app.request.get(`${url}/api/settings/workspace`)).text()).includes('"language":"en"')).toBe(true);
  await app.goto("about:blank");
  const saved = (await (await app.request.get(`${url}/api/settings/workspace`)).json()) as { layouts: { id: string; working?: object }[] };
  const working = saved.layouts.find((l) => l.id === "analyse")?.working;
  const layouts = [...saved.layouts.filter((l) => l.id !== "openings"), { id: "prepare", name: de["workspace.prepare"], saved: working }, { id: "own", name: "Mein Layout", saved: working }];
  await app.request.put(`${url}/api/settings/workspace`, { data: { ...saved, layouts }, headers: { origin: url } });
  await app.goto(url);
  await expect(app.getByRole("button", { name: /^Openings/ })).toBeVisible();
  // Names that the user has chosen stay.
  await expect(app.getByRole("button", { name: /^Mein Layout/ })).toBeVisible();
  await expect(app.getByRole("button", { name: "Add window" })).toBeVisible();
  await walk("reloaded");
  expect([...left]).toEqual([]);
});

const openLayoutDe = async (page: Page, id: string) =>
  page.getByRole("navigation", { name: de["workspace.layouts"] }).getByRole("button", { name: new RegExp(`^${de[`workspace.${id}`]}`) }).click();
