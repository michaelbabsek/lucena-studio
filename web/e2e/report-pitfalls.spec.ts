import { expect, relaunch, test } from "./app";

// Both 3. Bc4 and 4. d3 have trickier neighbours, so there is always something to find. Which one comes first varies.
const GAME = '[White "Ulm, Jan"]\n[Black "Rot, Eva"]\n[BlackElo "1712"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. d3 Be7 *';

test("finds moves in the report of a game that would have set more problems", async ({ app }) => {
  // Only finds that both engines have looked at deeply enough are shown. On a busy machine that takes a while.
  test.setTimeout(180_000);
  await relaunch(app, { version: 5, layouts: [{ id: "analyse", template: "analyse" }], active: "analyse", theme: "light", language: "en", activeBoard: 1, boards: { 1: { pgn: GAME, path: [0, 0, 0, 0, 0, 0, 0, 0], flipped: false, dirty: false } } });
  const tab = app.locator("[data-tour=tab]", { hasText: "Game Review" });
  await tab.click();
  const report = app.locator(".dv-groupview").filter({ has: tab });
  const section = report.getByRole("region", { name: "Pitfalls" });
  await expect(report.getByRole("button", { name: "Analyse game" })).toBeVisible();
  await expect(section).toHaveCount(0);
  await report.getByRole("button", { name: "Analyse game" }).click();

  // The side at the bottom of the board, against an opponent as strong as the one in the game.
  await expect(section.getByRole("button", { name: "Ulm" })).toHaveAttribute("aria-pressed", "true");
  await expect(section.getByRole("slider").first()).toHaveValue("1700");
  // The end of the analysis brings the turning points, which move the section down once more.
  await expect(report.getByRole("button", { name: "Add symbols" })).toBeVisible({ timeout: 45_000 });
  // More of the report arrives above the section and moves it down; the pointer needs it to stay where it is.
  let place = { y: -1, since: 0 };
  await expect
    .poll(async () => {
      const y = (await section.getByRole("slider").first().boundingBox())?.y ?? -1;
      if (y !== place.y) place = { y, since: Date.now() };
      return Date.now() - place.since;
    }, { intervals: [100], timeout: 30_000 })
    .toBeGreaterThan(1500);
  // Both sliders follow the pointer all the way when it takes hold of their knob.
  for (const [slider, from, to] of [[section.getByRole("slider").first(), 1700, 2000], [section.getByRole("slider").last(), 50, 100]] as const) {
    await slider.scrollIntoViewIfNeeded();
    const box = (await slider.boundingBox())!;
    const [min, max] = [Number(await slider.getAttribute("min")), Number(await slider.getAttribute("max"))];
    const x = (value: number) => box.x + 8 + ((box.width - 16) * (value - min)) / (max - min);
    await app.mouse.move(x(from), box.y + box.height / 2);
    await app.mouse.down();
    await app.mouse.move(x(to), box.y + box.height / 2, { steps: 10 });
    await app.mouse.up();
    await expect(slider).toHaveValue(String(to));
  }
  // With time to think hardly anybody goes wrong in so short a game.
  const pace = section.getByRole("combobox", { name: "Time control" });
  await expect(pace).toHaveValue("classical");
  await pace.selectOption("Blitz");
  await section.getByRole("button", { name: "Find pitfalls" }).click();
  await expect(section.getByText(/\d of 4 positions/)).toBeVisible();
  const row = section.getByRole("list", { name: "Finds" }).locator("[data-row]").first();
  await expect(row).toContainText("Gain", { timeout: 120_000 });
  await row.getByRole("button").click();

  // The find takes the place of the report, and its moves go into the notation of the game.
  await expect(report.getByRole("region", { name: "Played" })).toBeVisible();
  await expect(section).toBeHidden();
  const other = report.getByRole("region", { name: "Alternative" }).locator("[data-moves]");
  await other.click();
  await expect(other).toHaveAttribute("aria-current", "true");
  await app.keyboard.press("Escape");
  await expect(row).toBeVisible();
  await expect(app.locator('[data-tour=tab][title="Ulm – Rot"]')).toHaveCount(1);

  // The other side is another search.
  await section.getByRole("button", { name: "Rot" }).click();
  await expect(section.getByRole("list", { name: "Finds" })).toHaveCount(0);
  await expect(section.getByRole("button", { name: "Find pitfalls" })).toBeEnabled();
});
