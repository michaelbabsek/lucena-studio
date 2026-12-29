import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { api, expect, openLayout, test } from "./app";

const COURSE = `[Event "Chapter 1"]
[Result "*"]

1. e4 e5 2. Nf3 {Attacks the pawn.} Nc6 3. Bb5 *

[Event "Chapter 2"]
[Result "*"]

1. e4 c5 2. Nf3 d6 3. d4 *
`;
const tab = (page: Page, name: string) => page.locator("[data-tour=tab]", { hasText: name });
const status = (page: Page) => page.getByRole("region", { name: "Position on the board" });
const moves = (page: Page) => page.getByRole("group", { name: "Moves of the repertoire" });

async function click(page: Page, board: ReturnType<Page["locator"]>, ...squares: string[]) {
  for (const square of squares) {
    const box = await board.boundingBox();
    if (!box) throw new Error("no board");
    await page.mouse.click(box.x + ((square.charCodeAt(0) - 96.5) * box.width) / 8, box.y + ((8.5 - Number(square[1])) * box.height) / 8);
  }
}

test("opens with a board, its moves, the moves played, two engines and pitfalls", async ({ app }) => {
  await expect(app.locator("cg-board").first()).toBeVisible();
  for (const name of ["Notation", "Moves played", "Stockfish", "Lc0", "Pitfalls"]) await expect(tab(app, name)).toBeVisible();
});

test("imports a repertoire, jumps into it, adds a line from the board and asks for it", async ({ app }) => {
  // Without a repertoire the training says so.
  await openLayout(app, "Training");
  await expect(app.getByText("You have no repertoire yet.")).toBeVisible();
  await openLayout(app, "Analyse");
  await tab(app, "Repertoire").click();
  await app.locator('input[type="file"]').setInputFiles({ name: "Open games.pgn", mimeType: "application/x-chess-pgn", buffer: Buffer.from(COURSE) });
  await expect(app.getByRole("textbox", { name: "Name" })).toHaveValue("Open games");
  await app.getByRole("button", { name: "Create repertoire" }).click();
  await expect(app.getByText("Repertoire created, moves: 9.")).toBeVisible();

  // Jump to a move, and go on along the repertoire.
  await moves(app).locator('[data-move="0.1.0"]').click();
  await expect(status(app)).toContainText("In your repertoire");
  await status(app).getByRole("button", { name: /d6/ }).click();
  await status(app).getByRole("button", { name: /d4/ }).click();
  await expect(status(app)).toContainText("The line ends here.");

  // Moves of one's own lead out of it and are added.
  const board = app.locator("cg-board").first();
  await click(app, board, "c5", "d4", "f3", "d4");
  await expect(status(app)).toContainText("Not in your repertoire yet");
  await status(app).getByRole("button", { name: "Add line to the repertoire" }).click();
  await expect(app.getByText("Moves added: 2.")).toBeVisible();
  await expect(status(app)).toContainText("In your repertoire");
  await expect(moves(app).locator("[data-move]")).toHaveCount(11);
  await app.getByRole("button", { name: "Undo" }).click();
  await expect(moves(app).locator("[data-move]")).toHaveCount(9);
  await status(app).getByRole("button", { name: "Add line to the repertoire" }).click();
  await expect(moves(app).locator("[data-move]")).toHaveCount(11);
  // The line is saved in the repertoire, so the next jump uses the same board.
  await moves(app).locator('[data-move="0.0.0"]').click();
  await expect(app.locator("[data-tour=tab]", { hasText: "Board" })).toHaveCount(1);
  await expect(status(app)).toContainText("In your repertoire");

  // The training asks for a move of the repertoire, and not for the same one again.
  await openLayout(app, "Training");
  const question = app.getByRole("heading", { name: /White to move: what does your repertoire play/ });
  await expect(question).toBeVisible();
  await click(app, app.locator("cg-board").first(), "a2", "a3");
  await expect(app.getByRole("heading", { name: /is not in your repertoire/ })).toBeVisible();
  await app.getByRole("button", { name: "Show the move" }).click();
  await expect(app.getByRole("heading", { name: /Your repertoire plays/ })).toBeVisible();
  await expect(app.getByText("Right at the first try: 0 of 1")).toBeVisible();
  await app.getByRole("button", { name: "Next", exact: true }).click();
  await expect(question).toBeVisible();
});

test("shows the repertoire on the board that is selected", async ({ app }) => {
  const add = async (name: string, pgn: string, side: string) => {
    await app.locator('input[type="file"]').setInputFiles({ name: `${name}.pgn`, mimeType: "application/x-chess-pgn", buffer: Buffer.from(pgn) });
    await app.getByRole("combobox", { name: "You play" }).selectOption(side);
    await app.getByRole("button", { name: "Create repertoire" }).click();
  };
  const chosen = app.getByRole("combobox", { name: "Selected repertoire" });
  await tab(app, "Repertoire").click();
  await add("Open", "1. e4 e5 2. Nf3 Nc6 3. Bb5 *", "white");
  await app.locator(".dv-groupview").getByRole("button", { name: "New repertoire" }).click();
  await add("French", "1. e4 e6 2. d4 d5 3. Nc3 *", "black");
  await expect(chosen).toContainText("French");
  await moves(app).locator('[data-move="0.0"]').click();
  await chosen.selectOption({ label: "Open (White)" });
  // Both know 1. e4; the keys then go along the selected one.
  await expect(status(app)).toContainText("e5");
  await app.locator("cg-board").first().click({ position: { x: 2, y: 2 } });
  await app.keyboard.press("ArrowDown");
  await expect(status(app)).toContainText("The line ends here.");
  await expect(moves(app).locator('[aria-current="true"]')).toHaveText(/b5/);

  // The board remembers it, and still follows after a new start.
  await app.waitForTimeout(1500);
  await app.reload();
  await tab(app, "Repertoire").click();
  await expect(moves(app).locator('[aria-current="true"]')).toHaveText(/b5/);
  await chosen.selectOption({ label: "French (Black)" });
  await app.locator("cg-board").first().click({ position: { x: 2, y: 2 } });
  await app.keyboard.press("ArrowDown");
  await expect(moves(app).locator('[aria-current="true"]')).toHaveText(/c3/);
  await expect(tab(app, "Board")).toHaveCount(1);
});

test("practises the repertoires that are ticked and plays on from there against an engine", async ({ app }) => {
  const add = async (name: string, pgn: string, side: string) => {
    await app.locator('input[type="file"]').setInputFiles({ name: `${name}.pgn`, mimeType: "application/x-chess-pgn", buffer: Buffer.from(pgn) });
    await app.getByRole("combobox", { name: "You play" }).selectOption(side);
    await app.getByRole("button", { name: "Create repertoire" }).click();
  };
  await tab(app, "Repertoire").click();
  await add("Open", "1. e4 *", "white");
  await app.locator(".dv-groupview").getByRole("button", { name: "New repertoire" }).click();
  await add("French", "1. e4 e6 *", "black");
  await expect(app.getByRole("combobox", { name: "Selected repertoire" })).toContainText("French");

  await openLayout(app, "Training");
  const ticks = app.getByRole("group", { name: "Repertoires to practise" });
  const tick = (name: RegExp) => ticks.getByRole("checkbox", { name });
  await expect(tick(/French/)).toBeChecked();
  await expect(app.getByRole("heading", { name: /^Black to move/ })).toBeVisible();
  // With both, each of the two positions comes in turn, and the window says whose it is.
  await tick(/^All/).check();
  await app.getByRole("button", { name: "Show the move" }).click();
  await app.getByRole("button", { name: "Next", exact: true }).click();
  await expect(app.getByRole("heading", { name: /^White to move/ })).toBeVisible();
  await tick(/Open/).uncheck();
  await expect(app.getByRole("heading", { name: /^Black to move/ })).toBeVisible();
  await tick(/French/).uncheck();
  await expect(app.getByText("Tick the repertoires you want to practise.")).toBeVisible();
  await tick(/French/).check();

  // The move that was found counts: it is the engine's turn.
  // Black is below, so e7 is where White has d2.
  await click(app, app.locator("cg-board").first(), "d2", "d3");
  await expect(app.getByRole("heading", { name: /^Right/ })).toBeVisible();
  const dialog = app.getByRole("dialog");
  await app.getByRole("button", { name: "Continue from here against the computer" }).click();
  await expect(dialog.getByRole("button", { name: "Black", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("button", { name: "Custom position" })).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("combobox", { name: "Opponent" }).selectOption("stockfish");
  await dialog.getByRole("button", { name: "Start game" }).click();
  await expect(app.getByRole("list", { name: "Moves" }).getByRole("button")).toHaveCount(1, { timeout: 60_000 });
  await expect(app.getByText("Your move", { exact: true })).toBeVisible();

  // The choice outlasts a new start.
  await openLayout(app, "Training");
  await app.waitForTimeout(500);
  await tick(/^All/).check();
  await app.waitForTimeout(1500);
  await app.reload();
  await expect(tick(/^All/)).toBeChecked();
});

test("says that a repertoire is empty and asks nothing", async ({ app }) => {
  await tab(app, "Repertoire").click();
  await app.getByRole("combobox", { name: "Moves from" }).selectOption("empty");
  await app.getByRole("textbox", { name: "Name" }).fill("Plans");
  await app.getByRole("combobox", { name: "You play" }).selectOption("black");
  await app.getByRole("button", { name: "Create repertoire" }).click();
  await expect(status(app)).toContainText("This repertoire is empty.");
  await openLayout(app, "Training");
  await expect(app.getByText("This repertoire is empty.")).toBeVisible();
  await expect(app.locator("cg-board")).toHaveCount(0);
});

test("the bar at the left unfolds what the user has made, and what there is to look up", async ({ app }) => {
  const rail = app.getByRole("navigation", { name: "Files bar" });
  const own = rail.getByRole("button", { name: "My collection" });
  const lookUp = rail.getByRole("button", { name: "Look up" });
  const panel = app.getByRole("complementary", { name: "Files" });
  await expect(own).toHaveAttribute("aria-expanded", "true");

  // A repertoire is made and changed where the games are.
  await panel.getByRole("button", { name: "New repertoire" }).click();
  const dialog = app.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Moves from" }).selectOption("empty");
  await dialog.getByRole("textbox", { name: "Name" }).fill("Najdorf");
  await dialog.getByRole("combobox", { name: "You play" }).selectOption("black");
  await dialog.getByRole("button", { name: "Create repertoire" }).click();
  await expect(app.getByRole("combobox", { name: "Selected repertoire" })).toContainText("Najdorf (Black)");
  await panel.getByRole("button", { name: "Actions for Najdorf" }).click();
  await panel.getByRole("textbox", { name: "Name" }).fill("Sicilian");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Actions for Sicilian" })).toBeVisible();
  await tab(app, "Notation").click();
  await panel.getByRole("button", { name: /Sicilian$/ }).first().click();
  await expect(app.getByRole("combobox", { name: "Selected repertoire" })).toContainText("Sicilian (Black)");

  // Each icon brings its own games, and the one in front folds the files away.
  await lookUp.click();
  await expect(panel.getByRole("button", { name: /^Lichess masters/ })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Repertoires" })).toHaveCount(0);
  await lookUp.click();
  await expect(panel).toHaveCount(0);
  await own.click();
  await expect(panel.getByRole("button", { name: /^My games/ })).toHaveAttribute("aria-current", "true");
  await app.keyboard.press("ControlOrMeta+b");
  await expect(panel).toHaveCount(0);
  await expect(own).toHaveAttribute("aria-expanded", "false");
});

test("imports several repertoires at once and exports all of them", async ({ app }) => {
  const panel = app.getByRole("complementary", { name: "Files" });
  const dialog = app.getByRole("dialog");
  const choose = async (files: { name: string; mimeType: string; buffer: Buffer }[]) => {
    await panel.getByRole("button", { name: "New repertoire" }).click();
    await dialog.locator('input[type="file"]').setInputFiles(files);
  };
  const file = (name: string, text: string) => ({ name, mimeType: "application/x-chess-pgn", buffer: Buffer.from(text) });
  await expect(panel.getByRole("button", { name: "Export all repertoires" })).toHaveCount(0);
  await choose([file("Italian.pgn", "1. e4 e5 (1... c5 2. Nf3) 2. Nf3 Nc6 3. Bc4 *"), file("Black against d4.pgn", "1. d4 Nf6 2. c4 e6 *"), file("notes.pgn", "Dear diary"), file("Course.pgn", COURSE)]);
  // The colour is guessed and can be changed, and a file that is no PGN cannot be chosen.
  await expect(dialog.getByRole("combobox", { name: "You play in Italian.pgn" })).toHaveValue("white");
  await expect(dialog.getByRole("combobox", { name: "You play in Black against d4.pgn" })).toHaveValue("black");
  await expect(dialog.getByRole("checkbox", { name: "Import “notes.pgn”" })).toBeDisabled();
  await dialog.getByRole("textbox", { name: "Name for Italian.pgn" }).fill("Giuoco Piano");
  await dialog.getByRole("checkbox", { name: "Import “Course”" }).uncheck();
  await dialog.getByRole("button", { name: "Create 2 repertoires" }).click();
  await expect(app.getByText("Repertoires created: 2.")).toBeVisible();
  const books = async () => (await api.get(app, "/books")).map((b: { name: string; side: string }) => `${b.name} ${b.side}`);
  expect(await books()).toEqual(["Black against d4 black", "Giuoco Piano white"]);
  await expect(app.getByRole("combobox", { name: "Selected repertoire" })).toContainText("Giuoco Piano (White)");

  const download = app.waitForEvent("download");
  await panel.getByRole("button", { name: "Export all repertoires" }).click();
  const archive = { name: "repertoires.zip", mimeType: "application/zip", buffer: await readFile(await (await download).path()) };
  // One that is there already is not imported again unasked; one that was deleted comes back with name and colour.
  const [first] = (await api.get(app, "/books")) as { id: number }[];
  await app.evaluate((id) => window.lucena.backend(`/books/${id}`, { method: "DELETE" }), first!.id);
  await app.waitForTimeout(1000);
  await app.reload();
  await choose([archive]);
  await expect(dialog.getByRole("checkbox", { name: "Import “Giuoco Piano”" })).not.toBeChecked();
  await expect(dialog.getByText("Exists already")).toBeVisible();
  await dialog.getByRole("button", { name: "Create repertoire" }).click();
  await expect.poll(books).toEqual(["Black against d4 black", "Giuoco Piano white"]);

  // Together they are one.
  await choose([archive]);
  await dialog.getByRole("combobox", { name: "Several files" }).selectOption("one");
  await dialog.getByRole("textbox", { name: "Name" }).fill("Everything");
  await dialog.getByRole("button", { name: "Create repertoire" }).click();
  await expect(app.getByText("Repertoire created, moves: 11.")).toBeVisible();
});

test("imports a repertoire without moves and says that it is empty", async ({ app }) => {
  const dialog = app.getByRole("dialog");
  const choose = async (files: Record<string, string>) => {
    await app.getByRole("complementary", { name: "Files" }).getByRole("button", { name: "New repertoire" }).click();
    await dialog.locator('input[type="file"]').setInputFiles(Object.entries(files).map(([name, text]) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) })));
  };
  const books = async () => (await api.get(app, "/books")).map((b: { name: string; side: string }) => `${b.name} ${b.side}`);
  const endgame = '[Event "Bridge"]\n[SetUp "1"]\n[FEN "1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1"]\n\n1. Rd1+ Ke7 *';
  await choose({ "Plans.pgn": '[Event "Plans"]\n[Orientation "black"]\n\n*' });
  await expect(dialog.getByText("The repertoire is empty.")).toBeVisible();
  await dialog.getByRole("button", { name: "Create repertoire" }).click();
  await expect.poll(books).toEqual(["Plans black"]);

  await choose({ "Endgames.pgn": endgame, "Lines.pgn": "1. e4 e5 *", "German.pgn": "1. Te1 Te8 *", "notes.pgn": "Dear diary" });
  await expect(dialog.getByText("The repertoire is empty. Left out because they do not begin in the starting position: 1.")).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: "Import “Endgames”" })).toBeChecked();
  for (const name of ["German", "notes"]) await expect(dialog.getByRole("checkbox", { name: `Import “${name}` })).toBeDisabled();
  await dialog.getByRole("button", { name: "Create 2 repertoires" }).click();
  await expect.poll(async () => (await books()).sort()).toEqual(["Endgames white", "Lines white", "Plans black"]);
});
