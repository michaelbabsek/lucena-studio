import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./app";

const game = (white: string, black: string, date: string, moves: string, result = "1-0", more = "") =>
  `[Event "Club league"]\n[Date "${date}"]\n[White "${white}"]\n[Black "${black}"]\n[Result "${result}"]\n${more}\n${moves} ${result}\n`;
/** Quandt opens with the Spanish and answers 1. e4 with the Sicilian. */
const GAMES = [
  game("Quandt, Mirko", "Brenner, Falk", "2026.11.15", "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4"),
  game("Quandt, Mirko", "Ivers, Helene", "2026.10.04", "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6", "1/2-1/2"),
  game("Quandt, Mirko", "Ulm, Jan", "2026.09.12", "1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6 4. O-O"),
  game("Rot, Eva", "Quandt, Mirko", "2026.08.20", "1. e4 c5 2. Nf3 d6 3. d4 cxd4", "0-1", '[Round "7"]\n'),
  game("Brenner, Falk", "Quandt, Mirko", "2026.07.02", "1. d4 Nf6 2. c4 g6 3. Nc3 Bg7", "0-1"),
  game("Brenner, Falk", "Rot, Eva", "2026.06.01", "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5"),
].join("\n");

const NAME = "Quandt, Mirko";
const tab = (page: Page, title: string) => page.locator(`[data-tour=tab][title="${title}"]`);
const group = (page: Page, title: string) => page.locator(".dv-groupview").filter({ has: tab(page, title) });
/** The two windows of a player: the table of the games, and the moves that follow the board. */
const table = (page: Page, name = NAME) => group(page, name);
const moves = (page: Page, name = NAME) => group(page, `${name}: moves`);
const games = (page: Page, name = NAME) => table(page, name).getByRole("grid", { name: /^Games:/ });
const rows = (page: Page, name = NAME) => games(page, name).getByRole("row").filter({ hasNot: page.getByRole("columnheader") });
const filter = (where: Locator) => where.getByRole("combobox", { name: "Filter", exact: true });
const move = (page: Page, uci: string) => moves(page).locator(`button[data-move="${uci}"]`);
/** The moves of the board in front. The table covers them in the supplied layout. */
const notation = (page: Page) => page.locator('button[data-move^="0"]').filter({ visible: true });
const board = (page: Page) => page.locator("cg-board").filter({ visible: true }).first();

/** Puts the games into the first folder. The search asks the program anew, so the page does not have to be loaded again. */
async function store(page: Page, url: string) {
  const headers = { origin: url };
  const [folder] = (await (await page.request.get(`${url}/api/collections`)).json()) as { id: number }[];
  const sent = await page.request.post(`${url}/api/import?collection=${folder?.id}`, { data: Buffer.from(GAMES), headers });
  expect(sent.ok()).toBe(true);
  await expect.poll(async () => ((await (await page.request.get(`${url}/api/people?q=Quandt`)).json()) as { games: number }[])[0]?.games).toBe(5);
}
/** A name and Enter in one go, as somebody who knows what to type. */
async function lookUp(page: Page, name: string) {
  await expect(board(page)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("dialog").getByRole("combobox").fill(name);
  await page.keyboard.press("Enter");
}
/** Clicks two squares of the board in front, seen from White. */
async function drag(page: Page, from: string, to: string) {
  const box = await board(page).boundingBox();
  if (!box) throw new Error("no board");
  for (const square of [from, to]) await page.mouse.click(box.x + ((square.charCodeAt(0) - 96.5) * box.width) / 8, box.y + ((8.5 - Number(square[1])) * box.height) / 8);
}

test("opens the games and the moves of a player with a name and Enter, and the next player beside them", async ({ app, url }) => {
  await store(app, url);
  await lookUp(app, "quandt");
  await expect(app.getByRole("dialog")).toHaveCount(0);
  await expect(rows(app)).toHaveCount(5);
  // Seen from the player: won against Brenner, drawn with Ivers.
  await expect(rows(app).nth(0)).toContainText(/Won.*Brenner, Falk/);
  await expect(rows(app).nth(1)).toContainText(/Draw.*Ivers, Helene/);
  await expect(moves(app)).toBeVisible();
  // The board stays as it was.
  await expect(tab(app, "Kasparov – Topalov")).toBeVisible();

  await lookUp(app, "brenner");
  await expect(rows(app, "Brenner, Falk")).toHaveCount(3);
  await expect(tab(app, NAME)).toHaveCount(1);
  await lookUp(app, "quandt");
  await expect(tab(app, NAME)).toHaveCount(1);
  await expect(rows(app)).toHaveCount(5);
});

test("filters the games by result, text and headers, and the moves with them", async ({ app, url }) => {
  await store(app, url);
  await lookUp(app, "quandt");
  const record = table(app).getByRole("group", { name: "Result" });
  await record.getByRole("button", { name: "Draw: 1" }).click();
  await expect(rows(app)).toHaveCount(1);
  // The other results stay in sight, so that one can switch.
  await record.getByRole("button", { name: "Won: 4" }).click();
  await expect(rows(app)).toHaveCount(4);
  await record.getByRole("button", { name: "Won: 4" }).click();
  await expect(rows(app)).toHaveCount(5);

  await filter(table(app)).fill("ulm");
  await expect(table(app).getByRole("option", { name: /Ulm, Jan/ })).toBeVisible();
  await app.keyboard.press("Enter");
  await expect(rows(app)).toHaveCount(1);
  await expect(moves(app).getByRole("button", { name: "Opponent: ulm", exact: true })).toBeVisible();
  await moves(app).getByRole("button", { name: /^Remove filter:/ }).click();
  await expect(rows(app)).toHaveCount(5);

  await filter(table(app)).fill("round");
  await app.keyboard.press("Enter");
  await table(app).getByRole("option", { name: /^7/ }).click();
  await expect(rows(app)).toHaveCount(1);
  await expect(rows(app).first()).toContainText("Rot, Eva");
});

test("follows the board with the moves of the player until the position is held", async ({ app, url }) => {
  await store(app, url);
  await app.getByRole("button", { name: "Add window" }).click();
  await app.getByRole("menuitem", { name: "Board", exact: true }).click();
  await expect(tab(app, "Board")).toHaveCount(1);
  await lookUp(app, "quandt");
  await expect(move(app, "e2e4")).toBeVisible();
  await move(app, "e2e4").click();
  await expect(move(app, "e7e5")).toBeVisible();
  await drag(app, "e7", "e5");
  await expect(move(app, "g1f3")).toBeVisible();

  await moves(app).getByRole("button", { name: "Hold position" }).click();
  await board(app).click({ position: { x: 2, y: 2 } });
  await app.keyboard.press("ArrowLeft");
  await expect(moves(app).getByRole("group", { name: "Moves so far" })).toHaveText(/e4.*e5$/);
  await expect(move(app, "g1f3")).toBeVisible();
  await moves(app).getByRole("button", { name: "Hold position" }).click();
  await expect(move(app, "e7e5")).toBeVisible();
  await moves(app).getByRole("button", { name: "Black", exact: true }).click();
  await expect(move(app, "c7c5")).toBeVisible();
  // The table takes the position over.
  await moves(app).getByRole("button", { name: "Games with this position in the table" }).click();
  await expect(rows(app)).toHaveCount(4);
  await tab(app, "Notation").click();
  await expect(notation(app)).toHaveText([/e4/, /e5/]);
});

test.describe("online", () => {
  test("fetches an online account, keeps it apart from the user's games and removes it", async ({ app, url, context }) => {
    const asked: string[] = [];
    const answer = [
      game("rook-fan", "pawn-pusher", "2026.12.01", "1. d4 d5 2. c4 e6 3. Nc3", "1-0", '[Site "https://lichess.org/abcdefgh"]\n'),
      game("knight-out", "rook-fan", "2026.12.02", "1. e4 c6 2. d4 d5", "0-1", '[Site "https://lichess.org/ijklmnop"]\n'),
    ].join("\n");
    await context.route(/^https:\/\//, (route) => {
      asked.push(route.request().url());
      return route.fulfill({ body: answer, contentType: "application/x-chess-pgn", headers: { "access-control-allow-origin": "*" } });
    });
    const counts = async () =>
      Object.fromEntries(((await (await app.request.get(`${url}/api/sources`)).json()) as { id: string; games: number }[]).map((s) => [s.id, s.games]));
    const before = await counts();
    await expect(board(app)).toBeVisible();
    await app.keyboard.press("p");
    const search = app.getByRole("dialog");
    await search.getByRole("combobox").fill("rook-fan");
    await search.getByRole("option", { name: /Lichess or Chess\.com/ }).click();
    // Nothing is asked before the button.
    await expect(search.getByRole("textbox", { name: "User name" })).toHaveValue("rook-fan");
    expect(asked).toEqual([]);
    await search.getByRole("button", { name: "Get games", exact: true }).click();

    const name = "rook-fan";
    await expect(rows(app, name)).toHaveCount(2);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("https://lichess.org/api/games/user/rook-fan?");
    expect(await counts()).toEqual({ ...before, online: 2 });

    // An engine that is still loading would report that the page has gone.
    await expect(app.getByText(/Depth \d+/).filter({ visible: true }).first()).toBeVisible({ timeout: 45_000 });
    await app.waitForTimeout(1500);
    await app.reload();
    await expect(rows(app, name)).toHaveCount(2);
    const window = table(app, name);
    await window.getByRole("button", { name, exact: true }).click();
    await window.getByRole("button", { name: "Add online games" }).click();
    await window.getByRole("button", { name: "Remove", exact: true }).click();
    await window.getByRole("group", { name: "Remove" }).getByRole("button", { name: "Delete" }).click();
    await expect.poll(counts).toEqual(before);
    await expect(rows(app, name)).toHaveCount(0);
    expect(asked).toHaveLength(1);
  });
});

/** What sticks out to the side, unless it is meant to end in "…" or is only read out. */
const tooWide = (where: Locator) =>
  where.evaluate((group) =>
    [...group.querySelectorAll<HTMLElement>(".dv-content-container *")]
      .filter((e) => e.clientWidth > 1 && e.scrollWidth > e.clientWidth + 1)
      .filter((e) => {
        const style = getComputedStyle(e);
        return style.overflowX !== "visible" && style.textOverflow !== "ellipsis" && style.webkitLineClamp === "none";
      })
      .map((e) => `${e.tagName} ${e.className}: ${e.scrollWidth} in ${e.clientWidth}`),
  );

test("fits into narrow windows in both languages", async ({ app, url }) => {
  await store(app, url);
  await lookUp(app, "quandt");
  for (const language of ["en", "de"] as const) {
    if (language === "de") {
      await app.setViewportSize({ width: 1500, height: 940 });
      await app.getByRole("button", { name: "Window", exact: true }).click();
      await app.getByRole("menuitem", { name: "Deutsch" }).click();
      await expect(app.locator("html")).toHaveAttribute("lang", "de");
    }
    await app.setViewportSize({ width: 1150, height: 940 });
    const both = [table(app), group(app, language === "de" ? `${NAME}: Züge` : `${NAME}: moves`)];
    for (const window of both) {
      await expect.poll(async () => (await window.boundingBox())?.width).toBeLessThan(360);
      await expect.poll(() => tooWide(window), language).toEqual([]);
    }
    // The list of the filter stays inside its window.
    const input = table(app).getByRole("combobox", { name: "Filter", exact: true });
    await input.click();
    const list = table(app).getByRole("listbox");
    await expect(list).toBeVisible();
    const [inner, outer] = [await list.boundingBox(), await table(app).boundingBox()];
    if (!inner || !outer) throw new Error("no list");
    expect(inner.x).toBeGreaterThanOrEqual(outer.x);
    expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
    expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
    await app.keyboard.press("Escape");
  }
});
