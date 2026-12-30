import { api, expect, relaunch, test } from "./app";

const GAME = '[White "Ulm, Jan"]\n[Black "Rot, Eva"]\n[Result "1-0"]\n\n1. e4 e5 2. Qh5 Ke7 3. Qxe5# 1-0';

for (const theme of ["light", "dark"] as const)
  test(`marks good and bad moves in the review, in the notation and on the board (${theme})`, async ({ app }) => {
    await relaunch(app, { version: 5, layouts: [{ id: "analyse", template: "analyse" }], active: "analyse", theme, language: "en", activeBoard: 1, boards: { 1: { pgn: GAME, path: [0, 0, 0, 0], flipped: false, dirty: false } } });
    const tab = app.locator("[data-tour=tab]", { hasText: "Game Review" });
    await tab.click();
    const report = app.locator(".dv-groupview").filter({ has: tab });
    await report.getByRole("button", { name: "Analyse game" }).click();
    await expect(report.getByRole("button", { name: "Add symbols" })).toBeVisible({ timeout: 45_000 });
    await expect(report.getByRole("listitem").getByRole("img", { name: "Blunder" })).toHaveText("??");
    await expect(report.getByRole("table", { name: "Summary" }).locator("[data-quality]")).toHaveCount(5);
    await report.getByRole("button", { name: "Add symbols" }).click();
    await app.locator("[data-tour=tab]", { hasText: "Notation" }).click();
    await expect(app.locator('[data-move] [data-quality="blunder"]')).toHaveText("??");
    // 2… Ke7 on the board, with the review behind the notation.
    const mark = app.locator(".board-mark [data-quality]");
    await expect(mark).toHaveText("??");
    await expect(mark).toHaveAccessibleName("Blunder");
    await app.getByRole("button", { name: "Next move" }).first().click();
    await expect(mark).toHaveAttribute("data-quality", "best");
    await app.getByRole("button", { name: "Picture, options and move entry" }).click();
    await app.getByRole("checkbox", { name: "Quality of the move" }).uncheck();
    await expect(mark).toHaveCount(0);
  });

test("takes over what an engine window finds out by calculating longer", async ({ app }) => {
  const game = { moves: ["e2e4", "e7e5", "g1f3"], time: 1000 };
  const pgn = '[White "Ulm, Jan"]\n[Black "Rot, Eva"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 *';
  await relaunch(app, { version: 5, layouts: [{ id: "analyse", template: "analyse" }], active: "analyse", theme: "light", language: "en", activeBoard: 1, boards: { 1: { pgn, path: [0, 0, 0], flipped: false, dirty: false } } });
  const tab = app.locator("[data-tour=tab]", { hasText: "Game Review" });
  await tab.click();
  const report = app.locator(".dv-groupview").filter({ has: tab });
  await report.getByRole("button", { name: "Analyse game" }).click();
  await expect(report.getByRole("button", { name: "Add symbols" })).toBeVisible({ timeout: 45_000 });
  const depth = async () => ((await api.post(app, "/report/stored", game)) as { depth: number }[])[3]!.depth;
  const before = await depth();
  // The supplied layout has a Stockfish window, which goes on with the position on the board.
  await expect.poll(depth, { timeout: 60_000 }).toBeGreaterThan(before);
  await expect(app.locator(".board-mark [data-quality]")).toBeVisible();
});
