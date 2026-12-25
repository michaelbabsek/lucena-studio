// The pictures of the documentation, see docs/development/testing.md. Every picture starts its own fresh program.
import type { Locator, Page } from "@playwright/test";
import { expect, group, open, ownGames, shot, tab, test } from "./helpers";

const ITALIAN = "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 6. O-O a6 7. a4 Ba7 *";
const NAJDORF = "1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 *";
const QUEENS = "1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 h6 7. Bh4 b6 *";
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
const people = (page: Page) => expect(page.getByRole("list", { name: "What people play here" }).getByRole("listitem").first()).toContainText("%");
const close = (page: Page) => page.getByRole("dialog");

/** Opens one of the games that come with the program and goes to the given half move. */
async function classic(page: Page, players: RegExp, ply: number) {
  await page.getByRole("button", { name: /^Classics/ }).click();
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
  await classic(page, /Kasparov – Topalov/, 47);
  await tab(page, "Game table").click();
  await expect(page.getByRole("grid", { name: /^Games:/ }).getByRole("row").nth(5)).toBeVisible();
  await people(page);
  await deep(page);
  await shot(page, "workspace");
  await page.getByRole("combobox", { name: "Number of variations" }).selectOption("5");
  await deep(page);
  await shot(group(page, /Stockfish/), "engine");
  await shot(group(page, /Maia 3/), "maia");
});

test("german", async ({ page, url }) => {
  await open(page, url, { games: true, language: "de", boards: { 1: { pgn: ITALIAN, ply: 14 } } });
  await deep(page);
  await expect(page.getByRole("list", { name: "Was Menschen hier spielen" }).getByRole("listitem").first()).toContainText("%");
  await shot(page, "german");
});

test("openings-dark", async ({ page, url }) => {
  await open(page, url, { games: true, theme: "dark", layout: "prepare", boards: { 2: { pgn: NAJDORF, ply: 10 } } });
  await expect(page.getByText(/^[\d,]+ games$/).first()).toBeVisible();
  await expect(page.getByText("Total", { exact: true })).toBeVisible();
  await expect(page.getByText(/^[+−]\d\.\d\d$/).first()).toBeVisible();
  await shot(page, "openings-dark");
  await shot(group(page, "Moves played"), "explorer");
});

test("three-boards", async ({ page, url }) => {
  await page.setViewportSize({ width: 1500, height: 1080 });
  await open(page, url, { layout: "three", files: false, boards: { 1: { pgn: ITALIAN, ply: 14 }, 2: { pgn: NAJDORF, ply: 10 }, 3: { pgn: QUEENS, ply: 14 } } });
  await expect.poll(() => page.getByText(/Depth (1[89]|2\d)/).count(), { timeout: 120_000 }).toBeGreaterThanOrEqual(6);
  await expect(page.getByText("Total", { exact: true })).toHaveCount(3);
  await shot(page, "three-boards");
});

test("levels", async ({ page, url }) => {
  await open(page, url, { files: false, boards: { 1: { pgn: ITALIAN, ply: 6 } } });
  const window = await alone(page, "Moves by level", 960, 520);
  await expect(window.getByRole("button", { name: "Table" })).toBeVisible();
  await expect(window.getByText("%").first()).toBeVisible();
  await expect(window.getByRole("progressbar")).toHaveCount(0, { timeout: 120_000 });
  await page.waitForTimeout(3000);
  await shot(window, "levels");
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
  await classic(page, /Byrne – Fischer/, 34);
  const window = await alone(page, "Game report", 1280, 800);
  await window.getByRole("button", { name: "Analyse game" }).click();
  await expect(window.getByRole("button", { name: "Add symbols" })).toBeVisible({ timeout: 150_000 });
  // The line names whoever played this last, usually not a well-known player.
  await window.getByRole("paragraph").filter({ hasText: "Most recent" }).evaluate((line) => line.style.setProperty("visibility", "hidden"));
  await shot(window, "report");
});

test("tour", async ({ page, url }) => {
  // The tour of the first start, over a game that is already open.
  await open(page, url, { firstStart: true, games: true, boards: { 1: { pgn: ITALIAN, ply: 14 } } });
  await expect(close(page)).toContainText("1 of 5");
  await deep(page);
  await shot(page, "tour");
});

test("files", async ({ page, url }) => {
  await open(page, url, { games: true });
  await expect(files(page).getByRole("option")).toHaveCount(18);
  await page.setViewportSize({ width: 1200, height: 760 });
  await shot(page.getByRole("complementary", { name: "Files" }), "files");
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
  await page.getByRole("button", { name: /^Broadcasts 2026/ }).click();
  await page.getByRole("button", { name: "Table", exact: true }).click();
  const list = page.getByRole("grid", { name: /^Games:/ });
  await expect(list.getByRole("row").nth(1)).toBeVisible();
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("textbox", { name: "Player" }).fill("Carlsen, Magnus");
  await page.keyboard.press("Enter");
  await page.getByRole("textbox", { name: "Elo from" }).or(page.getByRole("spinbutton", { name: "Elo from" })).fill("2700");
  await page.keyboard.press("Enter");
  await page.getByRole("combobox", { name: "Whose rating" }).selectOption({ label: "of both" });
  await expect(page.getByRole("status").filter({ hasText: /of 9\d,\d{3} games/ })).toBeVisible();
  await expect(list).toHaveAttribute("aria-busy", "false");
  await shot(page, "game-table");
});

test("training", async ({ page, url }) => {
  await open(page, url, { games: true, layout: "train" });
  await page.getByRole("button", { name: "Create exercises" }).click();
  await expect(page.getByText("Search finished.")).toBeVisible({ timeout: 170_000 });
  await page.getByRole("status").filter({ hasText: "Search finished." }).getByRole("button", { name: "Close" }).click();
  const window = await alone(page, "My mistakes", 1100, 660);
  await expect(window.locator("cg-board")).toBeVisible();
  await shot(window, "training");
});

test("repertoire", async ({ page, url }) => {
  await open(page, url, { games: true, layout: "train" });
  const window = await alone(page, "Repertoire gaps", 1200, 800);
  await expect(window.getByText("Coverage")).toBeVisible();
  await expect(window.getByRole("button", { name: /^Set / }).first()).toBeVisible();
  await shot(window, "repertoire");
});

test("player", async ({ page, url }) => {
  await open(page, url, { layout: "train", files: false });
  const window = await alone(page, "Player profile", 1100, 860);
  const search = window.getByRole("combobox", { name: "Find a player" });
  await search.click();
  await search.fill("Carlsen, Magnus");
  await window.getByRole("option", { name: /^Carlsen, Magnus/ }).click();
  await expect(window.getByRole("heading", { name: "Carlsen, Magnus" })).toBeVisible();
  await expect(window.getByText("Performance", { exact: false }).first()).toBeVisible();
  await shot(window, "player");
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
  await page.getByRole("button", { name: "White", exact: true }).click();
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
