import { expect, relaunch, test } from "./app";

const GAME = '[White "Ulm, Jan"]\n[Black "Rot, Eva"]\n[Result "1-0"]\n\n1. e4 e5 2. Qh5 Ke7 3. Qxe5# 1-0';

for (const theme of ["light", "dark"] as const)
  test(`marks good and bad moves in the review and in the notation, not on the board (${theme})`, async ({ app }) => {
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
    await expect(app.locator(".board [data-quality]")).toHaveCount(0);
  });
