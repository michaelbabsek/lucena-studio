import { readFile } from "node:fs/promises";
import { api, begin, expect, famous, openLayout, relaunch, test } from "./app";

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

test("starts with an empty board and no games", async ({ app }) => {
  await expect(app.locator('[data-tour=tab][title="Board"]')).toHaveCount(1);
  expect(await api.get(app, "/collections")).toMatchObject([{ name: "My games", games: 0, sample: false }]);
  // Nothing to list there, but players and the live database.
  await app.getByRole("button", { name: "Look up", exact: true }).click();
  await expect(app.getByRole("button", { name: /^Lichess masters/ })).toBeVisible();
  await expect(app.getByRole("button", { name: /^Classics/ })).toHaveCount(0);
  await expect(files(app)).toHaveCount(0);
});

test("opens games from the file explorer on the current board and keeps unsaved moves", async ({ app }) => {
  await famous(app);
  await files(app).getByRole("option", { name: /Fischer.*Spassky/ }).click();
  await expect(app.locator("[data-tour=tab]", { hasText: "Fischer – Spassky" })).toBeVisible();
  await expect(files(app).locator("[aria-current=true]")).toContainText(/Fischer.*Spassky/);
  // Another click replaces the game, but not one that has been changed.
  await files(app).getByRole("option", { name: /Kasparov.*Topalov/ }).click();
  await expect(app.locator("[data-tour=tab]", { hasText: "Fischer – Spassky" })).toHaveCount(0);
  await app.getByRole("button", { name: "Good move" }).first().click();
  await files(app).getByRole("option", { name: /Carlsen.*Karjakin/ }).click();
  await expect(app.locator("[data-tour=tab]", { hasText: "Carlsen – Karjakin" })).toBeVisible();
  await expect(app.locator("[data-tour=tab]", { hasText: "Kasparov – Topalov" })).toBeVisible();
  // The other windows show the game in front, whichever that is.
  await expect(app.getByText("Carlsen, Magnus").first()).toBeVisible();
  await app.locator("[data-tour=tab]", { hasText: "Kasparov – Topalov" }).click();
  await expect(app.getByText("Kasparov, Garry").first()).toBeVisible();
});

test("adds boards to every layout and opens games on the selected one", async ({ app }) => {
  const tab = (name: string) => app.locator("[data-tour=tab]", { hasText: name });
  const add = async () => {
    await app.getByRole("button", { name: "Add window" }).click();
    await app.getByRole("menuitem", { name: "Board", exact: true }).click();
  };
  await famous(app);
  await add();
  await expect(tab("Board")).toHaveCount(1);
  await files(app).getByRole("option", { name: /Fischer.*Spassky/ }).click();
  await expect(tab("Fischer – Spassky")).toBeVisible();
  await expect(tab("Kasparov – Topalov")).toBeVisible();
  await tab("Kasparov – Topalov").click();
  await files(app).getByRole("option", { name: /Carlsen.*Karjakin/ }).click();
  await expect(tab("Carlsen – Karjakin")).toBeVisible();
  await expect(tab("Kasparov – Topalov")).toHaveCount(0);
  await expect(tab("Fischer – Spassky")).toBeVisible();

  // A board added to another layout is a new one and leaves the first layout alone.
  await openLayout(app, "Play");
  await add();
  // The first board is empty, so both are called "Board". The game against the engine keeps its board, hence the numbers.
  await expect(app.locator('[data-tour=tab][title="Board"]')).toHaveCount(2);
  await expect(tab("Fischer – Spassky")).toHaveCount(0);
  await files(app).getByRole("option", { name: /Kasparov.*Topalov/ }).click();
  await expect(tab("Kasparov – Topalov")).toBeVisible();
  await openLayout(app, "Analyse");
  await expect(tab("Fischer – Spassky")).toBeVisible();
  await expect(tab("Kasparov – Topalov")).toHaveCount(0);

  // An earlier version had a layout "Three boards". It goes, unless the user saved it.
  await app.waitForTimeout(1500);
  const saved = await api.get(app, "/settings/workspace");
  const { working } = saved.layouts.find((l: { id: string }) => l.id === "analyse");
  const reopen = async (three: object) => {
    const old = { ...saved, version: 3, active: "three", layouts: [...saved.layouts, { id: "three", template: "three", ...three }] };
    await relaunch(app, old);
  };
  const layouts = app.getByRole("navigation", { name: "Layouts" });
  await reopen({ working });
  await expect(layouts.getByRole("button", { name: /^Analyse/ })).toHaveAttribute("aria-current", "page");
  await expect(layouts.getByRole("button", { name: /^Three boards/ })).toHaveCount(0);
  await reopen({ saved: working });
  await openLayout(app, "Three boards");
  await expect(tab("Fischer – Spassky")).toBeVisible();

  // The same goes for "Openings", and the window "Repertoire gaps" disappears from every layout.
  const gaps = structuredClone(working);
  const [id] = Object.entries(gaps.panels).find(([, p]) => (p as { params: { kind: string } }).params.kind === "notation") as [string, unknown];
  gaps.panels[id].params = { kind: "repertoire" };
  const before = saved.layouts.filter((l: { id: string }) => l.id !== "openings");
  const openings = async (prepare: object) => {
    const old = { ...saved, version: 5, active: "prepare", layouts: [...before, { id: "prepare", template: "prepare", ...prepare }] };
    await relaunch(app, old);
  };
  await openings({ working: gaps });
  await expect(layouts.getByRole("button", { name: /^Analyse/ })).toHaveAttribute("aria-current", "page");
  // The one that comes with the program now, not the old one.
  await expect(layouts.getByRole("button", { name: /^Openings/ })).toHaveCount(1);
  await openLayout(app, "Openings");
  await expect(tab("Pitfalls")).toBeVisible();
  // Whoever kept the old one has no second.
  await openings({ saved: gaps });
  await expect(layouts.getByRole("button", { name: /^Openings/ })).toHaveCount(1);
  await expect(layouts.getByRole("button", { name: /^Openings/ })).toHaveAttribute("aria-current", "page");
  await expect(tab("Fischer – Spassky")).toBeVisible();
  await expect(tab("Moves played")).toBeVisible();
  await expect(tab("Notation")).toHaveCount(0);
  await expect(tab("workspace.kind")).toHaveCount(0);
});

test("counts the boards on screen from 1 and lets no engine work for a closed board", async ({ app }) => {
  await famous(app);
  const tab = (name: string) => app.locator("[data-tour=tab]", { hasText: name });
  const board = app.locator('[data-tour=tab][title="Board"]');
  const close = (which: import("@playwright/test").Locator) => which.click({ button: "middle" });
  const add = async () => {
    await app.getByRole("button", { name: "Add window" }).click();
    await app.getByRole("menuitem", { name: "Board", exact: true }).click();
  };
  const depth = app.getByText(/Depth (1\d|2\d)/).filter({ visible: true });
  await expect(depth.first()).toBeVisible({ timeout: 45_000 });

  // Unsaved moves keep the closed board, which must neither be worked on nor counted.
  await app.getByRole("button", { name: "Good move" }).first().click();
  await close(tab("Kasparov – Topalov"));
  await expect(app.getByText("The board of this window is closed.").first()).toBeVisible();
  await expect(depth).toHaveCount(0);
  await app.getByRole("button", { name: "Show the board again" }).first().click();
  await expect(tab("Kasparov – Topalov")).toBeVisible();
  await expect(depth.first()).toBeVisible({ timeout: 45_000 });

  // The windows follow a new board.
  await close(tab("Kasparov – Topalov"));
  await add();
  await expect(app.getByText("The board of this window is closed.")).toHaveCount(0);
  await expect(app.getByText("Starting position", { exact: true }).first()).toBeVisible();
  // The board stands beside the moves and does not cover them.
  await expect(app.locator(".dv-groupview", { has: board }).locator("[data-tour=tab]")).toHaveCount(1);
  await expect(app.getByRole("combobox", { name: "Linked board" })).toHaveCount(0);

  // However many boards were used and closed before, two boards side by side are 1 and 2.
  for (let i = 0; i < 4; i++) {
    const squares = app.locator("cg-board").first();
    const box = (await squares.boundingBox())!;
    for (const [x, y] of [[4.5, 6.5], [4.5, 4.5]] as const) await squares.click({ position: { x: (x * box.width) / 8, y: (y * box.height) / 8 } });
    await expect(app.getByRole("button", { name: "Previous move" }).first()).toBeEnabled();
    await close(board);
    await add();
  }
  await add();
  await expect(board).toHaveCount(2);
  await board.last().click();
  await app.locator(".dv-groupview", { has: app.locator("cg-board") }).first().getByRole("button", { name: "More actions" }).click();
  await app.getByRole("menuitem", { name: "Let it float" }).click();
  await expect(board).toHaveText([/1\s*Board$/, /2\s*Board$/]);
});

test("goes to the start and the end of a game with the arrow keys", async ({ app }) => {
  await famous(app);
  // In the list of games the same keys choose a game.
  await app.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(app.locator("[data-move]").first()).toBeVisible();
  await app.keyboard.press("ArrowUp");
  await expect(app.getByText("Starting position", { exact: true })).toBeVisible();
  await app.keyboard.press("ArrowDown");
  await expect(app.getByText("Move 44 of 44")).toBeVisible();
  // In a menu the same keys choose an entry.
  await app.getByRole("button", { name: "Game", exact: true }).click();
  await app.keyboard.press("ArrowDown");
  await app.keyboard.press("ArrowUp");
  await expect(app.getByRole("menu")).toBeVisible();
  await expect(app.getByText("Move 44 of 44")).toBeVisible();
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

  await expect(files(app).getByRole("option")).toHaveText([/1–0.*Brenner, Falk.*Wessling, Arne/, /0–1.*Ivers, Helene.*Brenner, Falk/]);
  await app.getByRole("button", { name: "Table", exact: true }).click();
  await list(app).getByRole("columnheader", { name: "Elo", exact: true }).last().getByRole("button").click();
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

test("changes the headers of an own game and leaves its moves alone", async ({ app }) => {
  const first = '[Event "League"]\n[White "Brenner, Falk"]\n[Black "Wessling, Arne"]\n[Result "1-0"]\n[WhiteTitle "FM"]\n\n1. e4 { [%clk 1:30:00] good } c5 (1... e5 $1 2. Nf3) 2. Nf3 1-0\n';
  const folder = (await api.get(app, "/collections"))[0].id;
  await api.post(app, `/import?collection=${folder}`, first);
  await expect.poll(async () => (await api.get(app, "/games")).total).toBe(1);
  const game = files(app).getByRole("option", { name: /Brenner, Falk/ });
  await app.reload();
  await game.click();
  await expect(app.locator("[data-tour=tab]", { hasText: "Brenner – Wessling" })).toBeVisible();
  await game.hover();
  await game.getByRole("button", { name: "Edit game details…" }).click();
  const dialog = app.getByRole("dialog", { name: "Edit game" });
  const field = (name: string) => dialog.getByLabel(name, { exact: true });
  await expect(field("White")).toHaveValue("Brenner, Falk");
  await expect(field("White: Title")).toHaveValue("FM");
  await field("Black").fill('Lind, Eva "Evi"');
  await dialog.getByRole("combobox", { name: /^Result/ }).selectOption("0-1");
  await field("Date").fill("24.12.2026");
  await field("White: Title").fill("IM");
  await dialog.getByRole("button", { name: "Add header" }).click();
  await app.keyboard.type("Größe");
  await dialog.getByPlaceholder("Value").last().fill("Halle 3");
  await expect(dialog.getByRole("alert")).toContainText("Only letters");
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await dialog.getByPlaceholder("Name in the PGN").last().fill("Hall");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const changed = files(app).getByRole("option", { name: /0–1.*Lind, Eva/ });
  await expect(changed).toBeVisible();
  await expect(app.locator("[data-tour=tab]", { hasText: "Brenner – Lind" })).toBeVisible();
  const id = (await api.get(app, "/games?limit=1")).games[0].id;
  const pgn = await api.text(app, `/games/mine/${id}/pgn`);
  for (const part of ['[Black "Lind, Eva \\"Evi\\""]', '[Date "2026.12.24"]', '[WhiteTitle "IM"]', '[Hall "Halle 3"]', "1. e4 { [%clk 1:30:00] good } 1... c5 (1... e5 $1 2. Nf3) 2. Nf3 0-1"]) expect(pgn).toContain(part);

  // Again, with the key: the window shows what is stored now.
  await files(app).focus();
  await app.keyboard.press("Home");
  await app.keyboard.press("e");
  await expect(field("Hall")).toHaveValue("Halle 3");
  await dialog.getByRole("button", { name: "Remove Hall" }).click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await api.text(app, `/games/mine/${id}/pgn`)).not.toContain("Hall");
  await app.keyboard.press("e");
  await expect(field("White: Title")).toHaveValue("IM");
});

test("analyses with Stockfish and plays against Maia", async ({ app }) => {
  await expect(app.getByText(/Depth (1\d|2\d)/).filter({ visible: true }).first()).toBeVisible({ timeout: 45_000 });
  await openLayout(app, "Play");
  await app.getByRole("button", { name: "New game", exact: true }).click();
  await app.getByRole("button", { name: "White", exact: true }).click();
  await app.getByRole("button", { name: "Start game" }).click();
  const box = await app.locator("cg-board").first().boundingBox();
  if (!box) throw new Error("no board");
  const square = (file: number, rank: number) => [box.x + ((file - 0.5) * box.width) / 8, box.y + ((8.5 - rank) * box.height) / 8] as const;
  await app.mouse.click(...square(5, 2));
  await app.mouse.click(...square(5, 4));
  // White's move and the reply of the engine, as the backend has stored them.
  const pgn = async () => (await api.get(app, "/settings/workspace"))?.boards?.[4]?.pgn ?? "";
  await expect.poll(pgn, { timeout: 30_000 }).toMatch(/1\. e4 [a-hN]\S+/);

  // The bar says nothing during the game, and works as soon as it is over.
  const bar = app.getByRole("meter").first();
  await expect(bar).toHaveAccessibleName("No engine evaluation of this position");
  await app.getByRole("button", { name: "Resign" }).click();
  await app.getByRole("button", { name: "Resign" }).click();
  await expect(bar).toHaveAccessibleName(/Evaluation [+−]?\d/, { timeout: 30_000 });
  await expect(bar).toHaveText(/^\d\.\d$/);
  const last = await bar.getAttribute("aria-label");
  await app.keyboard.press("ArrowUp");
  await expect(bar).not.toHaveAccessibleName(last ?? "");
  await expect(bar).toHaveAccessibleName(/Evaluation/, { timeout: 30_000 });
});

test("plays against Stockfish on its own time and without help from other windows", async ({ app }) => {
  await openLayout(app, "Play");
  await app.getByRole("button", { name: "Add window" }).click();
  await app.getByRole("menuitem", { name: /^Stockfish/ }).click();
  const engine = app.locator(".dv-groupview", { has: app.locator("[data-tour=tab]", { hasText: /^\W*(SF)?\s*Stockfish/ }) });
  await expect(engine.getByText(/Depth \d/).first()).toBeVisible({ timeout: 45_000 });
  await app.locator("[data-tour=tab]", { hasText: /^Play$/ }).click();
  await app.getByRole("button", { name: "New game", exact: true }).click();
  await app.getByRole("dialog").getByRole("combobox", { name: "Opponent" }).selectOption("stockfish");
  await app.getByRole("button", { name: "White", exact: true }).click();
  await app.getByRole("button", { name: "3+2" }).click();
  await app.getByRole("button", { name: "Start game" }).click();
  const bar = app.getByRole("meter").first();
  await expect(bar).toHaveAccessibleName("No engine evaluation of this position");
  const board = app.locator("cg-board").first();
  const box = (await board.boundingBox())!;
  for (const y of [6.5, 4.5]) await board.click({ position: { x: (4.5 * box.width) / 8, y: (y * box.height) / 8 } });
  await expect(app.getByRole("list", { name: "Moves" }).getByRole("button")).toHaveCount(2, { timeout: 60_000 });
  await expect(bar).toHaveAccessibleName("No engine evaluation of this position");

  // A hint is a move and no evaluation.
  await app.getByRole("button", { name: "Hint" }).click();
  await expect(app.getByText(/Stockfish suggests/)).toBeVisible({ timeout: 45_000 });
  await expect(bar).toHaveAccessibleName("No engine evaluation of this position");
  const window = app.locator("[data-tour=tab]", { hasText: /^\W*(SF)?\s*Stockfish/ });
  await window.click();
  await expect(app.getByText("No help while you play.")).toBeVisible();
  await app.getByRole("button", { name: "Go to the game" }).click();
  await app.getByRole("button", { name: "Resign" }).click();
  await app.getByRole("button", { name: "Resign" }).click();
  await expect(bar).toHaveAccessibleName(/Evaluation/, { timeout: 45_000 });
  await window.click();
  await expect(engine.getByText(/Depth \d/).first()).toBeVisible({ timeout: 45_000 });
});

test("plays against Lc0", async ({ app }) => {
  await openLayout(app, "Play");
  await app.getByRole("button", { name: "New game", exact: true }).click();
  await app.getByRole("combobox", { name: "Opponent" }).selectOption("lc0");
  await expect(app.getByRole("slider")).toHaveCount(0);
  await app.getByRole("button", { name: "White", exact: true }).click();
  await app.getByRole("button", { name: "3+2" }).click();
  await app.getByRole("button", { name: "Start game" }).click();
  const board = app.locator("cg-board").first();
  const box = (await board.boundingBox())!;
  const list = app.getByRole("list", { name: "Moves" }).getByRole("button");
  // Twice, as only the second time some of its clock is gone.
  for (const [file, count] of [[5, 2], [1, 4]] as const) {
    for (const rank of [2, 3]) await board.click({ position: { x: ((file - 0.5) * box.width) / 8, y: ((8.5 - rank) * box.height) / 8 } });
    await expect(list).toHaveCount(count, { timeout: 30_000 });
  }
});

test("takes a time of one's own and remembers it", async ({ app }) => {
  await openLayout(app, "Play");
  const open = () => app.getByRole("button", { name: "New game", exact: true }).click();
  const [minutes, seconds] = [app.getByRole("spinbutton", { name: "Minutes per side" }), app.getByRole("spinbutton", { name: "Seconds added per move" })];
  const start = app.getByRole("button", { name: "Start game" });
  await open();
  await expect(minutes).toHaveCount(0);
  await app.getByRole("button", { name: "Custom", exact: true }).click();
  await minutes.fill("");
  await expect(start).toBeDisabled();
  await minutes.fill("7.5");
  await seconds.fill("4");
  await app.waitForTimeout(800);
  await app.reload();
  await open();
  await expect(minutes).toHaveValue("7.5");
  await expect(seconds).toHaveValue("4");
  await app.getByRole("button", { name: "White", exact: true }).click();
  await start.click();
  await expect(app.getByRole("timer", { name: "Clock of White" }).first()).toHaveText("7:30");
  await app.getByRole("button", { name: "Stop", exact: true }).click();
  // One of the usual ones puts the fields away.
  await open();
  await app.getByRole("button", { name: "5+3" }).click();
  await expect(minutes).toHaveCount(0);
});

test("lets two engines play each other", async ({ app }) => {
  await openLayout(app, "Play");
  await app.getByRole("button", { name: "New game", exact: true }).click();
  const dialog = app.getByRole("dialog");
  await dialog.getByRole("button", { name: "Engine against engine" }).click();
  await dialog.getByRole("combobox", { name: "White" }).selectOption("stockfish");
  await dialog.getByRole("combobox", { name: "Black" }).selectOption("maia3-5m");
  await expect(dialog.getByRole("slider")).toHaveCount(1);
  // Mate in one, after which the engines stop.
  await dialog.getByRole("textbox", { name: "FEN" }).fill("7k/8/6K1/8/8/8/8/R7 b - - 0 1");
  await dialog.getByRole("button", { name: "Start game" }).click();
  await expect(app.getByText("Stockfish 19 wins")).toBeVisible({ timeout: 60_000 });
  await expect(app.getByRole("tab", { name: /^Stockfish .* – Maia/ })).toBeVisible();

  // Black begins the second one from the start. It goes on while the user looks back.
  await app.getByRole("button", { name: "New game", exact: true }).click();
  await dialog.getByRole("button", { name: "Engine against engine" }).click();
  await dialog.getByRole("combobox", { name: "White" }).selectOption("maia3-5m");
  await dialog.getByRole("button", { name: "Start game" }).click();
  const list = app.getByRole("list", { name: "Moves" }).getByRole("button");
  await expect(list.nth(2)).toBeVisible({ timeout: 60_000 });
  await list.first().click();
  await expect(list.nth(5)).toBeVisible({ timeout: 60_000 });
  await expect(list.first()).toHaveAttribute("aria-current", "true");
  await app.getByRole("button", { name: "Back to the game" }).click();
  await expect(list.first()).not.toHaveAttribute("aria-current", "true");
  await app.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(app.getByRole("button", { name: "New game", exact: true })).toBeVisible();
});

test("goes on from any board against an engine, or from a FEN", async ({ app }) => {
  const dialog = app.getByRole("dialog");
  const pressed = (name: string) => expect(dialog.getByRole("button", { name, exact: true })).toHaveAttribute("aria-pressed", "true");
  const here = app.getByRole("button", { name: "Continue from here against the computer" });
  await famous(app);
  // One move into the game.
  await app.locator("cg-board").first().click({ position: { x: 2, y: 2 } });
  await app.keyboard.press("Home");
  await app.keyboard.press("ArrowRight");
  await here.click();
  await pressed("Custom position");
  await pressed("White");
  const fen = dialog.getByRole("textbox", { name: "FEN" });
  const start = dialog.getByRole("button", { name: "Start game" });
  const shown = await fen.inputValue();
  expect(shown).not.toMatch(/^rnbqkbnr\/pppppppp\/8\/8\/8/);
  await fen.fill("8/8/8/8 w");
  await expect(dialog.getByText("This is not a legal position.")).toBeVisible();
  await expect(start).toBeDisabled();
  // The field always has the position that is chosen, and an empty one goes back to it.
  await fen.fill("");
  await fen.blur();
  await expect(fen).toHaveValue(shown);
  await dialog.getByRole("button", { name: "Starting position" }).click();
  await expect(fen).toHaveValue(/^rnbqkbnr\/pppppppp\/8/);
  await fen.fill("4k3/8/8/8/8/8/4P3/4K3 w - - 0 1");
  await pressed("Custom position");
  await fen.fill(shown);
  await pressed("Custom position");
  await dialog.getByRole("button", { name: "Black", exact: true }).click();
  await dialog.getByRole("combobox", { name: "Opponent" }).selectOption("stockfish");
  await start.click();
  // The move played before and the user to move: Black. The analysis keeps its board.
  const list = app.getByRole("list", { name: "Moves" });
  await expect(app.getByText("Your move", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(list).toHaveCount(0);
  await expect(here).toHaveCount(0);
  await openLayout(app, "Analyse");
  await expect(app.locator("[data-tour=tab]", { hasText: "Kasparov – Topalov" })).toBeVisible();

  // A pasted position, with the opponent chosen last. The running game stays.
  await here.click();
  await expect(dialog.getByRole("combobox", { name: "Opponent" })).toHaveValue("stockfish");
  await fen.fill("4k3/8/8/8/8/8/4P3/4K3 b - - 0 1");
  await dialog.getByRole("button", { name: "White", exact: true }).click();
  await start.click();
  await expect(list.getByRole("button")).toHaveCount(1, { timeout: 60_000 });
  await expect(app.getByRole("tab", { name: /^(Stockfish .* – You|You – Stockfish .*)$/ })).toHaveCount(2);
});

test("runs Stockfish in the browser, with several threads", async ({ page, url }) => {
  await begin(page, url);
  expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(true);
  await expect(page.getByText(/Depth (1\d|2\d)/).filter({ visible: true }).first()).toBeVisible({ timeout: 45_000 });
});

test("sets the strength of Maia from 600 to 2600 and moves old windows to the new network", async ({ app }) => {
  const maia = app.locator(".dv-groupview", { has: app.locator("[data-tour=tab]", { hasText: "Maia 3" }) });
  const strength = maia.getByRole("slider", { name: "Playing strength" });
  const popular = app.getByRole("list", { name: "What people play here" }).getByRole("listitem");
  const tab = (name: string) => app.locator("[data-tour=tab]", { hasText: name });
  await openLayout(app, "Openings");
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

  // A workspace that still names a network of Maia 1.
  await app.waitForTimeout(1500);
  const saved = await api.text(app, "/settings/workspace");
  expect(saved).toContain('"engine":"maia3-79m"');
  const old = JSON.parse(saved.replaceAll(/"engine":"maia3-79m"(,"elo":\d+)?/g, '"engine":"maia-1700"').replaceAll(/"elo":600,?/g, ""));
  // Supplied layouts get their new arrangement unless the user has saved them.
  for (const layout of old.layouts) if (layout.id === "openings") Object.assign(layout, { saved: layout.working });
  await relaunch(app, old);
  await expect(tab("Maia 3 (1700)")).toBeVisible();
  await expect(strength).toHaveValue("1700");
});

test("reviews a game with the engine of one's choice and estimates the Elo with Maia", async ({ app }) => {
  // Without a graphics processor Maia needs a minute or two for the many levels of 88 positions.
  test.setTimeout(240_000);
  await famous(app);
  await app.locator("[data-tour=tab]", { hasText: "Game Review" }).click();
  const report = app.locator(".dv-groupview", { has: app.locator("[data-tour=tab]", { hasText: "Game Review" }) });
  const engine = report.getByRole("combobox", { name: "Engine", exact: true });
  await expect(engine).toHaveValue("stockfish");
  await engine.selectOption("lc0");
  await expect(report.getByRole("combobox", { name: "Thinking time per position" })).toHaveValue("5000");
  await engine.selectOption("maia3-5m");
  await report.getByRole("button", { name: "Analyse game" }).click();
  const players = report.getByRole("table", { name: "Estimated Elo" });
  await expect(players.getByRole("row", { name: /Estimated Elo/ })).toContainText(/\d{3,4}.*\d{3,4}/, { timeout: 180_000 });
  await expect(report.getByRole("button", { name: "Stop" })).toHaveCount(0, { timeout: 180_000 });
  // A move of the list leads to its position.
  await report.getByRole("table", { name: "Strength for each move" }).getByRole("button").nth(2).click();
  await app.locator("[data-tour=tab]", { hasText: "Notation" }).click();
  await expect(app.getByText("Move 2 of 44")).toBeVisible();
});

test("brings a changed layout back without hiding moves that are not saved", async ({ app }) => {
  const tabs = app.locator("[data-tour=tab]");
  for (const name of ["Notation", "Moves played", "Stockfish", "Lc0", "Pitfalls"]) await expect(tabs.filter({ hasText: name })).toBeVisible();
  // Another board, side by side with nothing else, and a move on it.
  await app.getByRole("button", { name: "Add window" }).click();
  await app.getByRole("menuitem", { name: "Board", exact: true }).click();
  const board = app.locator("cg-board").filter({ visible: true }).first();
  const box = await board.boundingBox();
  if (!box) throw new Error("no board");
  for (const row of [6.5, 4.5]) await app.mouse.click(box.x + (4.5 * box.width) / 8, box.y + (row * box.height) / 8);
  await expect(app.getByText("Move 1 of 1")).toBeVisible();
  // The layout opened next shows the same board.
  await openLayout(app, "Openings");
  await tabs.filter({ hasText: "Notation" }).click();
  await expect(app.getByText("Move 1 of 1")).toBeVisible();
  // Also after the program was closed.
  await app.waitForTimeout(1500);
  await app.reload();
  await tabs.filter({ hasText: "Notation" }).click();
  await expect(app.getByText("Move 1 of 1")).toBeVisible();
  await openLayout(app, "Analyse");
  await tabs.filter({ hasText: "Lc0" }).hover();
  await tabs.filter({ hasText: "Lc0" }).getByRole("button", { name: "Close window" }).click();
  await expect(tabs.filter({ hasText: "Lc0" })).toHaveCount(0);
  await app.getByRole("navigation", { name: "Layouts" }).getByRole("button", { name: "Save, rename or delete the layout" }).click();
  await app.getByRole("menuitem", { name: "Restore the original arrangement" }).click();
  await expect(tabs.filter({ hasText: "Lc0" })).toBeVisible();
  await expect(app.getByText("Move 1 of 1")).toBeVisible();

  // Layouts that nobody has changed get the new arrangement and the new layout, changed ones stay.
  await app.waitForTimeout(1500);
  const saved = await api.get(app, "/settings/workspace");
  const { working } = saved.layouts.find((l: { id: string }) => l.id === "openings");
  const reopen = async (edited: boolean) => {
    const layouts = [{ id: "analyse", template: "analyse", working, edited }];
    await relaunch(app, { ...saved, version: 7, active: "analyse", layouts, boards: {} });
    await expect(app.getByRole("navigation", { name: "Layouts" }).getByRole("button", { name: /^Openings/ })).toBeVisible();
  };
  await reopen(false);
  await expect(tabs.filter({ hasText: "Lc0" })).toBeVisible();
  await reopen(true);
  await expect(tabs.filter({ hasText: "Maia 3" })).toBeVisible();
  await expect(tabs.filter({ hasText: "Lc0" })).toHaveCount(0);
});

test("changes the engine of a window and back again", async ({ app }) => {
  const tabs = app.locator("[data-tour=tab]");
  // The window beside Lc0, whatever its version of Stockfish is called.
  const window = app.locator(".dv-groupview", { has: tabs.filter({ hasText: /Stockfish|Maia/ }) });
  const choice = window.getByRole("combobox", { name: "Engine", exact: true });
  await expect(choice).toHaveValue("stockfish");
  await choice.selectOption("maia3-5m");
  await expect(tabs.filter({ hasText: "Maia 3 (1500)" })).toHaveCount(1);
  await expect(window.getByRole("slider", { name: "Playing strength" })).toHaveCount(1);
  await expect(tabs.filter({ hasText: "Lc0" })).toHaveCount(1);
  await choice.selectOption("stockfish");
  await expect(tabs.filter({ hasText: "Stockfish" })).toBeVisible();
  await expect(app.getByRole("list", { name: "Variations" }).getByRole("listitem").first()).toContainText(/[+−]?\d+\.\d\d/, { timeout: 30_000 });
});

test("remembers boards, layouts, language and colours", async ({ app }) => {
  await openLayout(app, "Play");
  await app.getByRole("button", { name: "Window", exact: true }).click();
  await app.getByRole("menuitem", { name: "Dark" }).click();
  await app.getByRole("button", { name: "Window", exact: true }).click();
  await app.getByRole("menuitem", { name: "Deutsch" }).click();
  await expect(app.getByRole("button", { name: "Fenster hinzufügen" })).toBeVisible();
  await expect.poll(async () => (await api.get(app, "/settings/workspace"))?.language).toBe("de");
  await app.reload();
  await expect(app.getByRole("button", { name: "Fenster hinzufügen" })).toBeVisible();
  await expect(app.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(app.locator("html")).toHaveAttribute("lang", "de");
});

test("keeps the look that was called dark before there were three", async ({ app }) => {
  const table = () => app.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const saved = { layouts: [{ id: "analyse", template: "analyse" }], active: "analyse", theme: "dark", language: "en", activeBoard: 1, boards: {} };
  await relaunch(app, { ...saved, version: 6 });
  await expect(app.locator("html")).toHaveAttribute("data-theme", "lucena");
  expect(await table()).toBe("rgb(89, 0, 10)");
  await app.getByRole("button", { name: "Window", exact: true }).click();
  await app.getByRole("menuitem", { name: "Dark" }).click();
  await expect(app.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await table()).toBe("rgb(14, 15, 16)");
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

test("shows the clocks beside the board, in finished games and in a running one", async ({ app }) => {
  const pgn = `[White "Anna"]\n[Black "Ben"]\n[Result "1-0"]\n[TimeControl "180+2"]\n\n1. e4 { [%clk 0:03:00] } 1... e5 { [%clk 0:02:58] } 2. Nf3 { [%clk 0:02:51] } 1-0`;
  await app.getByRole("button", { name: "Get games", exact: true }).click();
  await app.getByRole("menuitem", { name: "Import PGN files…" }).click();
  const dialog = app.getByRole("dialog");
  await dialog.locator('input[type="file"]').first().setInputFiles({ name: "clocks.pgn", mimeType: "application/x-chess-pgn", buffer: Buffer.from(pgn) });
  await dialog.getByRole("button", { name: /^Import/ }).click();
  await dialog.getByRole("button", { name: "View games" }).click();
  await app.getByRole("option", { name: /Anna.*Ben/ }).first().click();
  const [white, black] = [app.getByRole("timer", { name: "Clock of White" }).first(), app.getByRole("timer", { name: "Clock of Black" }).first()];
  await expect(white).toHaveText("2:51");
  await expect(black).toHaveText("2:58");
  // The arrow keys belong to the file list until the board is clicked.
  await app.locator("cg-board").first().click({ position: { x: 2, y: 2 } });
  await app.keyboard.press("ArrowUp");
  await expect(white).toHaveText("3:00");
  await expect(black).toHaveText("3:00");

  await openLayout(app, "Play");
  await app.getByRole("button", { name: "New game", exact: true }).click();
  await app.getByRole("button", { name: "3+2" }).click();
  await app.getByRole("button", { name: "White", exact: true }).click();
  await app.getByRole("button", { name: "Start game" }).click();
  await expect(app.getByRole("timer", { name: "Clock of White" })).toHaveText(["3:00", "3:00"]);
  const board = app.locator("cg-board").first();
  const box = (await board.boundingBox())!;
  for (const [x, y] of [[4.5, 6.5], [4.5, 4.5]] as const) await board.click({ position: { x: (x * box.width) / 8, y: (y * box.height) / 8 } });
  // After the answer the clock of the user runs, in both windows.
  await expect(app.getByRole("list", { name: "Moves" }).getByRole("button")).toHaveCount(2);
  await expect(app.getByRole("timer", { name: "Clock of White" })).toHaveText(["2:58", "2:58"]);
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
  const rebound = await request.get(url, { headers: { host: "example.org" } });
  expect(rebound.status()).toBe(403);
});

test("selects several games in the files, moves them to a new folder and exports them", async ({ app }) => {
  await famous(app);
  const rows = files(app).getByRole("option");
  const selected = files(app).getByRole("option", { selected: true });
  await expect(rows).toHaveCount(12);
  await rows.nth(1).hover();
  await rows.nth(1).locator("input").click();
  await rows.nth(3).click({ modifiers: ["Shift"] });
  await expect(selected).toHaveCount(3);
  const names = await selected.allInnerTexts();
  // Selecting opens nothing.
  await expect(app.locator("[data-tour=tab]", { hasText: "Kasparov – Topalov" })).toBeVisible();

  const panel = app.getByRole("complementary", { name: "Files" });
  await panel.getByRole("button", { name: "Move", exact: true }).click();
  await panel.getByRole("combobox", { name: "Move 3 games to" }).selectOption({ label: "New folder…" });
  await panel.getByRole("textbox", { name: "Name of the folder" }).fill("Lessons");
  await panel.getByRole("button", { name: "Move", exact: true }).first().click();
  await expect(app.getByText("3 games moved to Lessons.")).toBeVisible();
  await expect(selected).toHaveCount(0);
  await panel.getByRole("button", { name: /^Lessons/ }).first().click();
  await expect(rows).toHaveCount(3);
  expect((await rows.allInnerTexts()).sort()).toEqual(names.sort());

  const saved = async (button: import("@playwright/test").Locator) => {
    const download = app.waitForEvent("download");
    await button.click();
    return (await readFile(await (await download).path(), "utf8")).match(/^\[Event /gm)?.length;
  };
  expect(await saved(panel.getByRole("button", { name: "Export all 3" }))).toBe(3);
  await panel.getByRole("checkbox", { name: "Select all 3" }).check();
  await expect(selected).toHaveCount(3);
  await rows.first().locator("input").click();
  expect(await saved(panel.getByRole("button", { name: "Download" }))).toBe(2);

  // The keys do the same.
  await rows.first().click();
  await files(app).press("Escape");
  await expect(selected).toHaveCount(0);
  await files(app).press("Shift+ArrowDown");
  await expect(selected).toHaveCount(2);
  await files(app).press("ControlOrMeta+a");
  await expect(selected).toHaveCount(3);
});

test("a rematch asks again with everything as it was", async ({ app }) => {
  await openLayout(app, "Play");
  const dialog = app.getByRole("dialog");
  const pressed = (name: string) => expect(dialog.getByRole("button", { name, exact: true })).toHaveAttribute("aria-pressed", "true");
  /** Plays 1. e4 and gives up. */
  const resign = async () => {
    const board = app.locator("cg-board").filter({ visible: true }).first();
    const box = (await board.boundingBox())!;
    for (const y of [6.5, 4.5]) await board.click({ position: { x: (4.5 * box.width) / 8, y: (y * box.height) / 8 } });
    for (let i = 0; i < 2; i++) await app.getByRole("button", { name: "Resign" }).click();
  };
  await app.getByRole("button", { name: "New game", exact: true }).click();
  await dialog.getByRole("combobox", { name: "Opponent" }).selectOption("stockfish");
  await dialog.getByRole("button", { name: "White", exact: true }).click();
  await dialog.getByRole("button", { name: "5+3" }).click();
  await dialog.getByRole("button", { name: "Start game" }).click();
  await resign();
  // Twice, so that a colour that changes each time would be noticed.
  for (let i = 0; i < 2; i++) {
    await app.getByRole("button", { name: "Rematch", exact: true }).click();
    await expect(dialog.getByRole("combobox", { name: "Opponent" })).toHaveValue("stockfish");
    for (const name of ["White", "5+3", "You play", "Starting position"]) await pressed(name);
    if (i) break;
    await dialog.getByRole("button", { name: "Start game" }).click();
    await expect(dialog).toHaveCount(0);
    await resign();
  }
  // Without a new game the old one is still there.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(app.getByRole("button", { name: "Rematch", exact: true })).toBeVisible();
});
