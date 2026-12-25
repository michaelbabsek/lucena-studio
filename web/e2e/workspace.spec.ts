import { readFile } from "node:fs/promises";
import { expect, openLayout, test } from "./app";

const PGN = `[Event "Club league"]
[Date "2026.11.15"]
[White "Brenner, Falk"]
[Black "Wessling, Arne"]
[Result "1-0"]
[WhiteElo "1931"]
[BlackElo "1874"]

1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 1-0

[Event "Rapid"]
[Date "2026.10.04"]
[White "Ivers, Helene"]
[Black "Brenner, Falk"]
[Result "0-1"]

1. d4 d5 2. c4 e6 0-1

[Event "Broken"]
[White "A"]
[Black "B"]
[Result "*"]

1. e4 e5 2. Ke3 *
`;
const file = (name: string, text: string) => ({ name, mimeType: "application/x-chess-pgn", buffer: Buffer.from(text) });
const files = (page: import("@playwright/test").Page) => page.getByRole("listbox", { name: /^Files:/ });
const list = (page: import("@playwright/test").Page) => page.getByRole("grid", { name: /^Games:/ });

test("starts with a famous game on the first board", async ({ app }) => {
  await expect(app.locator("[data-tour=tab]", { hasText: "Kasparov – Topalov" })).toBeVisible();
});

test("opens games from the file explorer on the current board and keeps unsaved moves", async ({ app }) => {
  await app.getByRole("button", { name: /^Classics/ }).click();
  await files(app).getByRole("option", { name: /Fischer – Spassky/ }).click();
  await expect(app.locator("[data-tour=tab]", { hasText: "Fischer – Spassky" })).toBeVisible();
  await expect(files(app).getByRole("option", { selected: true })).toContainText("Fischer – Spassky");
  // Another click replaces the game, but not one that has been changed.
  await files(app).getByRole("option", { name: /Kasparov – Topalov/ }).click();
  await expect(app.locator("[data-tour=tab]", { hasText: "Fischer – Spassky" })).toHaveCount(0);
  await app.getByRole("button", { name: "Good move" }).first().click();
  await files(app).getByRole("option", { name: /Carlsen – Karjakin/ }).click();
  await expect(app.locator("[data-tour=tab]", { hasText: "Carlsen – Karjakin" })).toBeVisible();
  await expect(app.locator("[data-tour=tab]", { hasText: "Kasparov – Topalov" })).toBeVisible();
  // The other windows show the game in front, whichever that is.
  await expect(app.getByText("Carlsen, Magnus").first()).toBeVisible();
  await app.locator("[data-tour=tab]", { hasText: "Kasparov – Topalov" }).click();
  await expect(app.getByText("Kasparov, Garry").first()).toBeVisible();
});

test("imports files, skips duplicates, reports errors, filters and exports", async ({ app }) => {
  await app.getByRole("button", { name: "Get games", exact: true }).click();
  await app.getByRole("menuitem", { name: "Import PGN files…" }).click();
  const dialog = app.getByRole("dialog");
  await dialog.locator('input[type="file"]').first().setInputFiles([file("league.pgn", PGN), file("again.pgn", PGN)]);
  await dialog.getByRole("button", { name: /^Import/ }).click();
  await expect(dialog.getByRole("heading", { name: "Import finished" })).toBeVisible();
  await expect(dialog).toContainText("2 new");
  await expect(dialog).toContainText("2 already stored");
  await dialog.getByRole("button", { name: "View games" }).click();

  // One answer, and the games are seen from the user's side.
  await app.getByRole("button", { name: "Brenner, Falk" }).click();
  await expect(files(app).getByRole("option")).toHaveText([/Won.*Wessling, Arne.*1874/, /Won.*Ivers, Helene/]);
  await app.getByRole("button", { name: "Table", exact: true }).click();
  await list(app).getByRole("columnheader", { name: "Their Elo" }).getByRole("button").click();
  await expect(list(app).getByRole("row").nth(1)).toContainText("Wessling, Arne");
  await expect(list(app).getByRole("row")).toHaveCount(3);
  await list(app).getByRole("checkbox", { name: /Brenner, Falk – Wessling, Arne/ }).check();
  const download = app.waitForEvent("download");
  await app.getByRole("button", { name: "Export selection" }).click();
  const pgn = await readFile(await (await download).path(), "utf8");
  expect(pgn).toContain('[White "Brenner, Falk"]');
  expect(pgn).toContain("5. Nc3 a6 1-0");
  expect(pgn).not.toContain("Ivers");
});

test("analyses with Stockfish and plays against Maia", async ({ app, url }) => {
  await expect(app.getByText(/Depth (1\d|2\d)/).filter({ visible: true }).first()).toBeVisible({ timeout: 45_000 });
  await openLayout(app, "Play");
  await app.getByRole("button", { name: "White", exact: true }).click();
  await app.getByRole("button", { name: "Start game" }).click();
  const box = await app.locator("cg-board").first().boundingBox();
  if (!box) throw new Error("no board");
  const square = (file: number, rank: number) => [box.x + ((file - 0.5) * box.width) / 8, box.y + ((8.5 - rank) * box.height) / 8] as const;
  await app.mouse.click(...square(5, 2));
  await app.mouse.click(...square(5, 4));
  // White's move and the reply of the engine, as the server has stored them.
  const pgn = async () => (await (await app.request.get(`${url}/api/settings/workspace`)).json())?.boards?.[4]?.pgn ?? "";
  await expect.poll(pgn, { timeout: 30_000 }).toMatch(/1\. e4 [a-hN]\S+/);
});

test("sets the strength of Maia from 600 to 2600 and moves old windows to the new network", async ({ app, url }) => {
  const strength = app.getByRole("slider", { name: "Playing strength" });
  const popular = app.getByRole("list", { name: "What people play here" }).getByRole("listitem");
  const tab = (name: string) => app.locator("[data-tour=tab]", { hasText: name });
  await expect(tab("Maia 3 (1500)")).toBeVisible();
  // From the famous game on the board back to the start position.
  await app.keyboard.press("Home");
  await expect(popular.filter({ hasText: "e4" })).toContainText("%", { timeout: 30_000 });
  const share = () => popular.filter({ hasText: "e4" }).innerText();
  const before = await share();
  await strength.fill("2600");
  await expect(tab("Maia 3 (2600)")).toBeVisible();
  await expect.poll(share).not.toBe(before);
  await strength.fill("600");
  await expect(tab("Maia 3 (600)")).toBeVisible();
  // The older networks remain, with their smaller range.
  await app.getByRole("combobox", { name: "Network" }).selectOption("maia-1");
  await expect(tab("Maia 1100")).toBeVisible();
  await expect(strength).toHaveAttribute("max", "1900");

  // A workspace saved by version 0.1.0, which only knew those.
  await app.waitForTimeout(1500);
  const saved = await (await app.request.get(`${url}/api/settings/workspace`)).text();
  expect(saved).toContain('"engine":"maia-1100"');
  const old = saved.replaceAll("maia-1100", "maia-1700").replace('"version":3', '"version":2');
  await app.goto("about:blank");
  await app.request.put(`${url}/api/settings/workspace`, { data: old, headers: { "content-type": "application/json", origin: url } });
  await app.goto(url);
  await expect(tab("Maia 3 (1700)")).toBeVisible();
  await expect(strength).toHaveValue("1700");
});

test("remembers boards, layouts, language and colours", async ({ app }) => {
  await openLayout(app, "Play");
  await app.getByRole("button", { name: "Window", exact: true }).click();
  await app.getByRole("menuitem", { name: "Dark" }).click();
  await app.getByRole("button", { name: "Window", exact: true }).click();
  await app.getByRole("menuitem", { name: "Deutsch" }).click();
  await expect(app.getByRole("button", { name: "Fenster hinzufügen" })).toBeVisible();
  const saved = app.waitForResponse((r) => r.url().endsWith("/settings/workspace") && r.request().method() === "PUT");
  await saved;
  await app.reload();
  await expect(app.getByRole("button", { name: "Fenster hinzufügen" })).toBeVisible();
  await expect(app.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(app.locator("html")).toHaveAttribute("lang", "de");
});

test("moves a window into its own browser window and back", async ({ app, context }) => {
  await openLayout(app, "Play");
  const opened = context.waitForEvent("page");
  await app.getByRole("button", { name: "Open in its own window" }).first().click();
  const popout = await opened;
  await expect(popout.locator("cg-board")).toBeVisible();
  await expect(popout.locator("html")).toHaveAttribute("lang", "en");
  await popout.close();
  await expect(app.locator("cg-board").first()).toBeVisible();
});

test("fetches games of an account in the browser", async ({ app, context }) => {
  await context.route("https://lichess.org/**", (route) =>
    route.fulfill({ body: PGN, contentType: "application/x-chess-pgn", headers: { "access-control-allow-origin": "*" } }),
  );
  await app.getByRole("button", { name: "Get games", exact: true }).click();
  await app.getByRole("menuitem", { name: "Get from account…" }).click();
  const dialog = app.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "User name" }).fill("example-player");
  await dialog.getByRole("button", { name: "Get games", exact: true }).click();
  await expect(dialog).toContainText("2 new games.");
});

test("answers only its own page", async ({ request, url }) => {
  const page = await request.get(url);
  expect(page.headers()["content-security-policy"]).toContain("default-src 'self'");
  const foreign = await request.get(`${url}/api/sources`, { headers: { origin: "https://example.org" } });
  expect(foreign.status()).toBe(403);
  const rebound = await request.get(`${url}/api/sources`, { headers: { host: "example.org" } });
  expect(rebound.status()).toBe(403);
});
