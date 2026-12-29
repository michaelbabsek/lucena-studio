// The pictures of the documentation, see docs/development/testing.md. Every picture starts its own fresh program.
import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { api, expect, group, open, ownGames, shot, tab, test } from "./helpers";

const ITALIAN = "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 6. O-O a6 7. a4 Ba7 *";
const NAJDORF = "1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 *";
/** Morphy's game at the opera, with notes of our own. */
const ANNOTATED = `[White "Morphy, Paul"]
[Black "Duke Karl / Count Isouard"]
[Event "Paris Opera"]
[Date "1858.11.02"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 $6 {Pins the knight, but gives up the bishop too early.} 4. dxe5 Bxf3 (4... dxe5 $4 5. Qxd8+ Kxd8 6. Nxe5 {and White has simply won a pawn.}) 5. Qxf3 dxe5 6. Bc4 Nf6 $6 7. Qb3 {A double attack on f7 and b7.} Qe7 8. Nc3 (8. Qxb7 Qb4+ {trades the queens and lets Black breathe.}) 8... c6 9. Bg5 b5 $2 10. Nxb5 $1 {Development counts more than material.} cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 $1 Rxd7 14. Rd1 {Every white piece joins in.} Qe6 15. Bxd7+ Nxd7 16. Qb8+ $3 Nxb8 17. Rd8# 1-0`;

const files = (page: Page) => page.getByRole("listbox", { name: /^Files:/ });
/** Waits until every engine has looked deep enough; narrow windows hide the number, so its text counts. */
const deep = (where: Locator | Page, text = /(Depth|Tiefe) 2\d/) => expect(where.getByText(text).first()).toHaveText(text, { timeout: 90_000 });
/** Lc0 needs a while to start, a picture without its lines would say nothing. */
const lc0 = (page: Page) => expect(group(page, /Lc0/)).toContainText(/[+\u2212-]?\d[.,]\d\d/, { timeout: 90_000 });
const people = (page: Page) => expect(page.getByRole("list", { name: "What people play here" }).getByRole("listitem").first()).toContainText("%");
const close = (page: Page) => page.getByRole("dialog");

/** Stores one of the famous games among the own ones, opens it and goes to the given half move. */
async function classic(page: Page, players: RegExp, ply: number) {
  const games = (await readFile("e2e/famous.pgn", "utf8")).split(/\n(?=\[Event )/);
  const pgn = games.find((g) => players.test(g.replace(/\s+/g, " ")));
  if (!pgn) throw new Error(`no game ${players}`);
  const { total } = await api.get(page, "/games");
  await api.post(page, `/import?collection=${(await api.get(page, "/collections"))[0].id}`, pgn);
  await expect.poll(async () => (await api.get(page, "/games")).total).toBe(total + 1);
  await page.reload();
  await files(page).getByRole("option", { name: players }).click();
  await expect(tab(page, players)).toBeVisible();
  // With the focus in the file list, the keys would walk through the games instead of the moves.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Home");
  for (let i = 0; i < ply; i++) await page.keyboard.press("ArrowRight");
}

/** Gives one window the whole workspace, in a browser window that suits its content. */
async function alone(page: Page, name: string | RegExp, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await tab(page, name).click();
  await group(page, name).getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Maximise" }).click();
  return group(page, name);
}

async function menu(page: Page, button: string, item: string) {
  await page.getByRole("button", { name: button, exact: true }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

test("workspace", async ({ page, url }) => {
  await open(page, url, { games: true });
  await classic(page, /Kasparov.*Topalov/, 47);
  await tab(page, "Game table").click();
  await expect(page.getByRole("grid", { name: /^Games:/ }).getByRole("row").nth(5)).toBeVisible();
  await deep(page);
  await lc0(page);
  await shot(page, "workspace");
  await group(page, /Stockfish/).getByRole("combobox", { name: "Number of variations" }).selectOption("5");
  await deep(page);
  await shot(group(page, /Stockfish/), "engine");
  await page.getByRole("navigation", { name: "Layouts" }).getByRole("button", { name: /^Openings/ }).click();
  await people(page);
  await shot(group(page, /Maia 3/), "maia");
});

test("german", async ({ page, url }) => {
  await open(page, url, { games: true, language: "de", boards: { 1: { pgn: ITALIAN, ply: 14 } } });
  await deep(page);
  await lc0(page);
  await shot(page, "german");
});

test("openings-dark", async ({ page, url }) => {
  await open(page, url, { games: true, theme: "dark", layout: "openings", boards: { 1: { pgn: NAJDORF, ply: 10 } } });
  await expect(group(page, "Moves played")).toContainText(/\d %|\d%/);
  await people(page);
  await shot(page, "openings-dark");
  await shot(group(page, "Moves played"), "explorer");
});

test("levels", async ({ page, url }) => {
  await open(page, url, { files: false, layout: "openings", boards: { 1: { pgn: ITALIAN, ply: 6 } } });
  const window = await alone(page, "Moves by level", 960, 520);
  await expect(window.getByRole("button", { name: "Table" })).toBeVisible();
  await expect(window.getByText("%").first()).toBeVisible();
  await expect(window.getByRole("progressbar")).toHaveCount(0, { timeout: 120_000 });
  await page.waitForTimeout(3000);
  await shot(window, "levels");
});

test("pitfalls", async ({ page, url }) => {
  await open(page, url, { files: false, boards: { 1: { pgn: "1. e4 e5 2. Nf3 Nc6 *", ply: 4 } } });
  const window = await alone(page, "Pitfalls", 960, 460);
  await window.getByRole("button", { name: "Search", exact: true }).first().click();
  // The first lines come soon, good ones take longer.
  await expect(window.getByText(/positions, 0:[3-5]\d/)).toBeVisible({ timeout: 90_000 });
  await window.getByRole("button", { name: "Stop", exact: true }).click();
  await window.getByRole("button", { name: "All numbers" }).first().click();
  await shot(window, "pitfalls");
  await window.getByRole("list", { name: "Lines found" }).getByRole("button").first().click();
  await expect(window.getByRole("table")).toBeVisible();
  await shot(window, "pitfalls-line");
});

test("notation", async ({ page, url }) => {
  await open(page, url, { boards: { 1: { pgn: ANNOTATED, ply: 19 } } });
  await page.setViewportSize({ width: 900, height: 620 });
  const window = await alone(page, "Notation", 900, 530);
  await expect(window.getByText("Development counts more than material.")).toBeVisible();
  await shot(window, "notation");
});

test("report", async ({ page, url }) => {
  await open(page, url);
  await classic(page, /Byrne.*Fischer/, 34);
  const window = await alone(page, "Game Review", 1280, 800);
  await window.getByRole("button", { name: "Analyse game" }).click();
  await expect(window.getByRole("button", { name: "Add symbols" })).toBeVisible({ timeout: 150_000 });
  // The line names whoever played this last, usually not a well-known player.
  await window.getByRole("paragraph").filter({ hasText: "Most recent" }).evaluate((line) => line.style.setProperty("visibility", "hidden"));
  await shot(window, "report");
});

test("report-pitfalls", async ({ page, url }) => {
  // An ordinary club game with invented players: a masterpiece leaves little to improve.
  const pgn = '[White "Ulm, Jan"]\n[Black "Rot, Eva"]\n[WhiteElo "1620"]\n[BlackElo "1580"]\n[Result "1/2-1/2"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. d3 Nf6 5. O-O d6 6. h3 O-O 7. Nc3 h6 8. a3 a6 9. Be3 Bxe3 10. fxe3 Be6 11. Bxe6 fxe6 12. d4 exd4 13. exd4 Qe8 14. Qd3 Qg6 15. Rae1 Rae8 16. e5 Qxd3 17. cxd3 Nd5 1/2-1/2';
  await open(page, url, { boards: { 1: { pgn, ply: 5 } } });
  const window = await alone(page, "Game Review", 1280, 1300);
  await window.getByRole("button", { name: "Analyse game" }).click();
  await expect(window.getByRole("button", { name: "Add symbols" })).toBeVisible({ timeout: 150_000 });
  const section = window.getByRole("region", { name: "Pitfalls" });
  await section.getByRole("button", { name: "Find pitfalls" }).click();
  await expect(section.getByText("Finished")).toBeVisible({ timeout: 200_000 });
  await expect(section.locator("[data-row]").first()).toBeVisible();
  await shot(section, "report-pitfalls");
});

test("elo", async ({ page, url }) => {
  await open(page, url);
  await classic(page, /Byrne.*Fischer/, 34);
  const window = await alone(page, "Game Review", 1280, 800);
  await window.getByRole("combobox", { name: "Engine", exact: true }).selectOption("maia3-5m");
  await window.getByRole("button", { name: "Analyse game" }).click();
  await expect(window.getByRole("button", { name: /Stop|Analyse game|Continue/ })).toHaveCount(0, { timeout: 150_000 });
  await shot(window, "elo");
});

test("tour", async ({ page, url }) => {
  // The tour of the first start, over a game that is already open.
  await open(page, url, { firstStart: true, games: true, boards: { 1: { pgn: ITALIAN, ply: 14 } } });
  await expect(close(page)).toContainText("1 of 5");
  await deep(page);
  await shot(page, "tour");
});

test("files", async ({ page, url }) => {
  await page.goto(url);
  for (const [name, side, pgn] of [["Italian Game", "white", "1. e4 e5 2. Nf3 Nc6 3. Bc4 *"], ["Najdorf", "black", "1. e4 c5 2. Nf3 d6 *"]]) {
    await api.post(page, "/books", { name, side, pgn });
  }
  await open(page, url, { games: true });
  await expect(files(page).getByRole("option")).toHaveCount(18);
  await page.setViewportSize({ width: 1200, height: 760 });
  await shot(page.locator("[data-tour=files]"), "files");
});

test("edit", async ({ page, url }) => {
  await open(page, url, { games: true });
  const game = files(page).getByRole("option").first();
  await game.click();
  await game.hover();
  await game.getByRole("button", { name: "Edit game details…" }).click();
  const dialog = close(page);
  for (const [name, value] of [["WhiteTitle", "FM"], ["Annotator", "Brenner, Falk"]] as const) {
    await dialog.getByRole("button", { name: "Add header" }).click();
    await dialog.getByPlaceholder("Name in the PGN").last().fill(name);
    await dialog.getByPlaceholder("Value").last().fill(value);
  }
  await shot(dialog, "edit");
});

test("import", async ({ page, url }) => {
  await open(page, url);
  await menu(page, "Get games", "Import PGN files…");
  await close(page).locator('input[type="file"]').first().setInputFiles({ name: "club-games-2026.pgn", mimeType: "application/x-chess-pgn", buffer: Buffer.from(await ownGames()) });
  await close(page).getByRole("button", { name: /^Import/ }).click();
  await expect(close(page).getByRole("heading", { name: "Import finished" })).toBeVisible();
  await expect(close(page)).toContainText("18 new");
  await shot(close(page), "import");
});

test("account", async ({ page, url }) => {
  await open(page, url);
  await menu(page, "Get games", "Get from account…");
  // Only typed, never sent: nothing leaves this machine.
  await close(page).getByRole("textbox", { name: "User name" }).fill("falk-brenner");
  await expect(close(page).getByRole("button", { name: "Get games", exact: true })).toBeEnabled();
  await shot(close(page), "account");
});

test("game-table", async ({ page, url }) => {
  await open(page, url, { files: true });
  await page.getByRole("button", { name: "Look up", exact: true }).click();
  await page.getByRole("button", { name: /^Broadcasts 2026/ }).click();
  await page.getByRole("button", { name: "Table", exact: true }).click();
  const list = page.getByRole("grid", { name: /^Games:/ });
  await expect(list.getByRole("row").nth(1)).toBeVisible();
  const filter = page.getByRole("combobox", { name: "Filter", exact: true });
  await filter.fill("Carlsen, Magnus");
  await expect(page.getByRole("option", { name: /Carlsen, Magnus/ }).last()).toBeVisible();
  await page.keyboard.press("Enter");
  await filter.fill("2700");
  await page.keyboard.press("Enter");
  await expect(list).toHaveAttribute("aria-busy", "false");
  await shot(page, "game-table");
});

test("training", async ({ page, url }) => {
  await open(page, url, { games: true, layout: "train" });
  await page.getByRole("combobox", { name: "Source of the exercises" }).selectOption("mine");
  await page.getByRole("checkbox", { name: /Brenner, Falk/ }).check();
  await page.getByRole("button", { name: "Create exercises" }).click();
  await expect(page.getByText("Search finished.")).toBeVisible({ timeout: 170_000 });
  await page.getByRole("status").filter({ hasText: "Search finished." }).getByRole("button", { name: "Close" }).click();
  const window = await alone(page, "Training", 1100, 660);
  await expect(window.locator("cg-board")).toBeVisible();
  await shot(window, "training");
});

test("book", async ({ page, url }) => {
  await open(page, url, { files: false, boards: { 1: { pgn: "*", ply: 0 } } });
  await tab(page, "Repertoire").click();
  const pgn = `${NAJDORF}\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 {The Spanish.} a6 4. Ba4 Nf6 5. O-O *\n\n1. e4 e6 2. d4 d5 3. Nc3 *\n\n1. e4 c5 2. Nf3 Nc6 3. Bb5 g6 4. Bxc6 *\n`;
  await page.locator('input[type="file"]').setInputFiles({ name: "White with e4.pgn", mimeType: "application/x-chess-pgn", buffer: Buffer.from(pgn) });
  await page.getByRole("button", { name: "Create repertoire" }).click();
  await page.getByRole("group", { name: "Moves of the repertoire" }).locator('[data-move="0.0.0.0.0.0.0.0.0.0"]').click();
  const board = await page.locator("cg-board").first().boundingBox();
  if (!board) throw new Error("no board");
  for (const square of ["c1", "e3"]) await page.mouse.click(board.x + ((square.charCodeAt(0) - 96.5) * board.width) / 8, board.y + ((8.5 - Number(square[1])) * board.height) / 8);
  await expect(page.getByRole("button", { name: "Add line to the repertoire" })).toBeVisible();
  await deep(page);
  // The message about the new repertoire is gone by then.
  await expect(page.getByText("Repertoire created")).toHaveCount(0);
  await shot(page, "book");
});

/** Looks a player up from the bar, as the guide describes it. */
async function lookUp(page: Page, name: string) {
  await page.getByRole("button", { name: "Look up a player" }).click();
  await close(page).getByRole("combobox").fill(name);
  await close(page).getByRole("option", { name: new RegExp(`^${name}`) }).first().click();
  // The moves have a tab of their own, which begins with the same name.
  const window = group(page, new RegExp(`^${name}$`));
  await expect(window.getByRole("grid", { name: /^Games:/ }).getByRole("row").nth(5)).toBeVisible();
  return window;
}

test("player", async ({ page, url }) => {
  await open(page, url, { files: false, boards: { 1: { pgn: "1. e4 *", ply: 1 } } });
  const window = await lookUp(page, "Carlsen, Magnus");
  await expect(group(page, "Carlsen, Magnus: moves").locator("button[data-move]").first()).toBeVisible();
  await deep(page);
  const filter = window.getByRole("combobox", { name: "Filter", exact: true });
  await filter.fill("2700");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(window.getByRole("grid")).toHaveAttribute("aria-busy", "false");
  await shot(page, "player");
});

test("filter", async ({ page, url }) => {
  await open(page, url, { files: false });
  await lookUp(page, "Carlsen, Magnus");
  const window = await alone(page, /^Carlsen, Magnus$/, 1000, 520);
  const filter = window.getByRole("combobox", { name: "Filter", exact: true });
  await filter.fill("2700");
  await page.keyboard.press("Enter");
  await filter.fill("tournament");
  await page.keyboard.press("Enter");
  await expect(window.getByRole("option").nth(2)).toBeVisible();
  await shot(window, "filter", true);
});

test("tournaments", async ({ page, url }) => {
  await open(page, url, { files: false });
  await menu(page, "Add window", "Tournaments");
  const window = await alone(page, "Tournaments", 1200, 800);
  await window.getByRole("textbox", { name: /Search/ }).fill("Norway Chess 2026");
  await window.getByText("Norway Chess 2026 · Open").click();
  await expect(window.getByText("Carlsen, Magnus").first()).toBeVisible();
  await shot(window, "tournaments");
});

test("play", async ({ page, url }) => {
  await open(page, url, { layout: "practise", games: true });
  await page.getByRole("button", { name: "New game", exact: true }).click();
  await page.getByRole("button", { name: "White", exact: true }).click();
  await page.getByRole("button", { name: "10+5" }).click();
  await page.getByRole("button", { name: "Start game" }).click();
  const board = await page.locator("cg-board").first().boundingBox();
  if (!board) throw new Error("no board");
  const click = (square: string) =>
    page.mouse.click(board.x + ((square.charCodeAt(0) - 96.5) * board.width) / 8, board.y + ((8.5 - Number(square[1])) * board.height) / 8);
  const moves = [["e2", "e4"], ["g1", "f3"], ["f1", "c4"], ["e1", "g1"], ["d2", "d3"]] as const;
  for (const [i, [from, to]] of moves.entries()) {
    await click(from);
    await click(to);
    // Wait for the answer of the engine, it is in the list of moves as well.
    await expect(page.getByRole("list", { name: "Moves" }).getByRole("button")).toHaveCount(2 * i + 2);
  }
  await shot(page, "play");
});

test("palette", async ({ page, url }) => {
  await open(page, url, { games: true, boards: { 1: { pgn: ITALIAN, ply: 6 } } });
  await deep(page);
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Carlsen");
  await expect(close(page).getByRole("option").nth(4)).toBeVisible();
  await page.waitForTimeout(1000);
  await shot(page, "palette");
});

test("shortcuts", async ({ page, url }) => {
  await open(page, url);
  await menu(page, "Window", "Keyboard shortcuts");
  await expect(close(page)).toBeVisible();
  await shot(close(page), "shortcuts");
});

test("pitfalls-repertoire", async ({ page, url }) => {
  const pgn = "1. e4 e5 (1... c5 2. Nf3 d6 3. Bc4 Nf6 4. d3) (1... e6 2. d4 d5 3. exd5) (1... c6 2. d3 d5 3. Nd2) 2. Nf3 Nc6 (2... Nf6 3. d3) 3. Bc4 Bc5 4. d3 *";
  await page.goto(url);
  await api.post(page, "/books", { name: "White: 1.e4", side: "white", pgn });
  await open(page, url, { files: false, boards: { 1: { pgn: "*", ply: 0 } } });
  const window = await alone(page, "Pitfalls", 960, 560);
  await window.getByRole("button", { name: "Repertoire", exact: true }).click();
  await window.getByRole("button", { name: /^Search \d+ positions/ }).click();
  await expect(window.getByText("Finished")).toBeVisible({ timeout: 150_000 });
  await expect(window.getByRole("list", { name: "Finds" }).locator("[data-row]").nth(1)).toBeVisible();
  await shot(window, "pitfalls-repertoire");
});
