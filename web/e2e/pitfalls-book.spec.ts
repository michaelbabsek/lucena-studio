import { expect, test } from "./app";

// Both 3. Bc4 and 4. d3 have trickier neighbours, so there is always something to find. Which one comes first varies.
const LINES = "1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. d3 Be7 *";

type Saved = { layouts: { working?: { panels: Record<string, { params: { kind: string; board?: number } }> } }[]; boards: Record<number, unknown> };

test("searches a repertoire for trickier moves and adds one beside the old move", async ({ app, url }) => {
  // Only finds that both engines have looked at deeply enough are shown. On a busy machine that takes a while.
  test.setTimeout(180_000);
  const created = await app.request.post(`${url}/api/books`, { data: { name: "Open games", side: "white", pgn: LINES }, headers: { origin: url } });
  expect(created.ok()).toBe(true);
  // Two boards side by side. The windows belong to the first one, which shows a game with unsaved moves.
  await app.getByRole("button", { name: "Add window" }).click();
  await app.getByRole("menuitem", { name: "Board", exact: true }).click();
  const second = app.locator(".dv-groupview").filter({ has: app.locator("[data-tour=tab]", { hasText: "Board" }) });
  await second.getByRole("button", { name: "More actions", exact: true }).click();
  await app.getByRole("menuitem", { name: "At the right edge", exact: true }).click();
  await expect(app.locator("[data-tour=tab]", { hasText: "Pitfalls" })).toBeVisible();
  const setting = `${url}/api/settings/workspace`;
  await expect.poll(async () => (await (await app.request.get(setting)).text()).match(/"kind":"board"/g)?.length).toBe(2);
  await app.goto("about:blank");
  const saved = (await (await app.request.get(setting)).json()) as Saved;
  for (const layout of saved.layouts) for (const { params } of Object.values(layout.working?.panels ?? {})) if (params.board && params.kind !== "board") params.board = 1;
  saved.boards = { ...saved.boards, 1: { pgn: '[White "Ulm, Jan"]\n[Black "Rot, Eva"]\n\n1. d4 d5 *', path: [0], flipped: false, dirty: true } };
  await app.request.put(setting, { data: saved, headers: { origin: url } });
  await app.goto(url);
  const tab = app.locator("[data-tour=tab]", { hasText: "Pitfalls" });
  await tab.click();
  const panel = app.locator(".dv-groupview").filter({ has: tab });
  await panel.getByRole("button", { name: "Repertoire", exact: true }).click();
  await expect(panel.getByRole("combobox", { name: "Repertoire" })).toContainText("Open games (White)");
  await panel.getByRole("button", { name: "Search 4 positions" }).click();
  await expect(panel.getByText(/\d of 4 positions/)).toBeVisible();

  const rows = panel.getByRole("list", { name: "Finds" }).locator("[data-row]");
  await expect(rows.first()).toBeVisible({ timeout: 120_000 });
  await rows.first().getByRole("button").first().click();
  await panel.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(panel.getByRole("region", { name: "Your repertoire" })).toBeVisible();
  // The board goes along.
  const other = panel.getByRole("region", { name: "Alternative" }).locator("[data-moves]");
  await other.click();
  await expect(other).toHaveAttribute("aria-current", "true");
  // The game with unsaved moves kept its board. The window has gone along to the new one, so there is only one more beside the two.
  const boards = app.locator('[data-tour=tab][title="Board"], [data-tour=tab][title="Ulm – Rot"]');
  await expect(boards).toHaveCount(3);
  await panel.getByRole("region", { name: "Your repertoire" }).locator("[data-moves]").click();
  await other.click();
  await app.keyboard.press("ArrowRight");
  await expect(boards).toHaveCount(3);

  const add = panel.getByRole("button", { name: "To repertoire" });
  await add.click();
  await expect(panel.getByRole("button", { name: "In repertoire" })).toBeDisabled();
  const [book] = (await (await app.request.get(`${url}/api/books`)).json()) as { id: number }[];
  const { pgn } = (await (await app.request.get(`${url}/api/books/${book?.id}`)).json()) as { pgn: string };
  // The old line is still the main one.
  expect(pgn.replace(/\s*\([^()]*\)\s*/g, " ")).toMatch(/1\. e4 .*e5 2\. Nf3 .*Nc6 3\. Bc4 .*Nf6 4\. d3/s);
  expect(pgn).toContain("(");
  await panel.getByRole("button", { name: "All finds" }).click();
  await expect(rows.first()).toBeVisible();
});
