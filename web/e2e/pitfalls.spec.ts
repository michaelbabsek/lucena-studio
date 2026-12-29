import { expect, relaunch, test } from "./app";

test("finds lines in which people go wrong and shows them on the board", async ({ app }) => {
  const pgn = "1. e4 e5 2. Nf3 Nc6 *";
  await relaunch(app, { version: 5, layouts: [{ id: "analyse", template: "analyse" }], active: "analyse", theme: "light", language: "en", activeBoard: 1, boards: { 1: { pgn, path: [0, 0, 0, 0], flipped: true, dirty: false } } });
  const tab = app.locator("[data-tour=tab]", { hasText: "Pitfalls" });
  await tab.click();
  const panel = app.locator(".dv-groupview").filter({ has: tab });
  await panel.getByRole("combobox", { name: "Number of lines" }).selectOption("Top 3");
  await panel.getByRole("button", { name: "Search", exact: true }).first().click();

  const rows = panel.getByRole("list", { name: "Lines found" }).locator("[data-row]");
  await expect(rows.first()).toBeVisible({ timeout: 60_000 });
  expect(await rows.count()).toBeLessThanOrEqual(3);
  // The side to move counts, not the one at the bottom of the board.
  const side = panel.getByTitle("The search is for the side to move");
  await expect(side).toHaveText("White");

  // Into the line: it begins after its first move, and the arrow keys walk through it.
  await rows.first().locator("[data-card]").click();
  const line = panel.getByRole("group", { name: "Line", exact: true });
  await expect(line.getByRole("table")).toBeVisible();
  await expect(line.locator("p [aria-current]")).toHaveText((await line.locator("p button").first().textContent()) ?? "");
  await app.keyboard.press("ArrowDown");
  await expect(line.getByRole("button", { name: "One move forward" })).toBeDisabled();
  await app.keyboard.press("ArrowLeft");
  await expect(line.getByRole("button", { name: "One move forward" })).toBeEnabled();
  await app.keyboard.press("ArrowUp");
  await expect(line.getByRole("button", { name: "One move back" })).toBeDisabled();
  // A reply of the opponent goes to the board.
  await line.getByRole("row").nth(1).getByRole("button").first().click();
  await expect(line.locator("tr.bg-selected")).toHaveCount(1);
  // At the end every answer lies beside the line; one move back is the end again.
  await app.keyboard.press("ArrowDown");
  await expect(line.getByRole("button", { name: "One move forward" })).toBeDisabled();
  await line.getByRole("row").nth(1).getByRole("button").first().click();
  await expect(line.locator("p [aria-current]")).toHaveCount(0);
  await app.keyboard.press("ArrowLeft");
  await expect(line.locator("p [aria-current]")).toHaveText((await line.locator("p button").last().textContent()) ?? "");

  // Back in the list its card has the focus, but news of the search do not fetch it again.
  await app.keyboard.press("Escape");
  await expect(rows.locator("button:focus")).toHaveCount(1);
  const stop = panel.getByRole("button", { name: "Stop", exact: true });
  await stop.focus();
  const news = panel.getByText(/positions, \d+:\d\d/);
  for (let i = 0; i < 2; i++) {
    const before = (await news.textContent()) ?? "";
    await expect(news).not.toHaveText(before);
  }
  await expect(stop).toBeFocused();
  await rows.first().locator("[data-card]").click();

  await stop.click();
  await expect(panel.getByText("Stopped")).toBeVisible();
  await expect(line).toBeVisible();
  await line.getByRole("button", { name: "All lines" }).focus();
  await app.keyboard.press("Escape");
  await expect(rows.first()).toBeVisible();

  // A card unfolds to all its numbers with their names, without opening the line.
  await rows.first().getByRole("button", { name: "All numbers" }).click();
  await expect(rows.locator("[aria-expanded=true]")).toHaveCount(1);
  await expect(rows.locator("dl").getByText("Given away")).toBeVisible();
  await expect(rows.locator("dl").getByText(/pawns$/)).toBeVisible();
  // It is still unfolded on the way back from the line.
  await rows.first().locator("[data-card]").click();
  await expect(line).toBeVisible();
  await app.keyboard.press("Escape");
  await expect(rows.locator("dl")).toHaveCount(1);

  // The board is back at the searched position together with the list.
  await expect(panel.getByRole("button", { name: "Search here" })).toBeHidden();

  // A line ends with the opponent to move, so a search from there is for the other side.
  await rows.first().locator("[data-card]").click();
  await panel.getByRole("button", { name: "Search here" }).click();
  await expect(side).toHaveText("Black");
});

test("searches the position on the board, not an earlier one of the game", async ({ app }) => {
  const asked: { moves: string[]; elo: number; pace: string }[] = [];
  await app.exposeFunction("told", (text: string) => asked.push(JSON.parse(text)));
  await app.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...said: unknown[]) {
      const { type, text } = said[0] as { type?: string; text?: string };
      if (type === "send" && text?.includes('"pace"')) (window as unknown as { told: (text: string) => void }).told(text);
      return post.apply(this, said as [unknown]);
    } as Worker["postMessage"];
  });
  const last = () => asked.at(-1)?.moves.length;
  const pgn = "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. d3 Nf6 5. O-O d6 *";
  await relaunch(app, { version: 5, layouts: [{ id: "analyse", template: "analyse" }], active: "analyse", theme: "light", language: "en", activeBoard: 1, boards: { 1: { pgn, path: [0, 0, 0, 0], flipped: false, dirty: false } } });
  const tab = app.locator("[data-tour=tab]", { hasText: "Pitfalls" });
  await tab.click();
  const panel = app.locator(".dv-groupview").filter({ has: tab });
  const button = (name: string) => panel.getByRole("button", { name, exact: true });
  const rows = panel.getByRole("list", { name: "Lines found" }).locator("[data-row]");
  // The small network, because there is no graphics processor here.
  await panel.getByRole("combobox").filter({ has: app.locator('option[value="maia3-5m"]') }).selectOption("maia3-5m");
  await button("Search").click();
  await expect(rows.first()).toBeVisible({ timeout: 60_000 });
  expect(last()).toBe(4);

  // A running search follows the board, once and not at every move on the way.
  await tab.focus();
  for (let i = 0; i < 4; i++) await app.keyboard.press("ArrowRight");
  await expect(rows).toHaveCount(0);
  await expect.poll(last).toBe(8);
  expect(asked).toHaveLength(2);
  await expect(panel.getByText("After 4…")).toBeVisible();

  // Another strength starts it again in the same place.
  await panel.getByRole("slider").first().focus();
  await app.keyboard.press("ArrowRight");
  await expect.poll(() => asked.length).toBe(3);
  expect(last()).toBe(8);
  expect(asked[2]?.elo).not.toBe(asked[1]?.elo);
  // So does another time control.
  expect(asked[2]?.pace).toBe("classical");
  await panel.getByRole("combobox", { name: "Time control" }).selectOption("Blitz");
  await expect.poll(() => asked.at(-1)?.pace).toBe("blitz");
  expect(last()).toBe(8);
  await expect(rows.first()).toBeVisible({ timeout: 60_000 });

  // A stopped one stays with its position: gone elsewhere, back on return, and the next search is for the new one.
  await button("Stop").click();
  await tab.focus();
  await app.keyboard.press("ArrowLeft");
  await app.keyboard.press("ArrowLeft");
  await expect(rows).toHaveCount(0);
  await app.keyboard.press("ArrowRight");
  await app.keyboard.press("ArrowRight");
  await expect(rows.first()).toBeVisible();
  await app.keyboard.press("ArrowLeft");
  await app.keyboard.press("ArrowLeft");
  await button("Search").click();
  await expect.poll(last).toBe(6);
  expect(asked).toHaveLength(5);
});

test("fills up the list where opponents hardly go wrong", async ({ app }) => {
  await relaunch(app, { version: 5, layouts: [{ id: "analyse", template: "analyse" }], active: "analyse", theme: "light", language: "en", activeBoard: 1, boards: { 1: { pgn: "1. e4 c5 *", path: [0, 0], flipped: false, dirty: false } } });
  const tab = app.locator("[data-tour=tab]", { hasText: "Pitfalls" });
  await tab.click();
  const panel = app.locator(".dv-groupview").filter({ has: tab });
  await panel.getByRole("button", { name: "Search", exact: true }).click();
  const list = panel.getByRole("list", { name: "Lines found" });
  await expect(list.locator("[data-row]")).toHaveCount(10, { timeout: 60_000 });
  await expect(list.getByText("Opponents hardly go wrong here")).toHaveCount(1);
});
