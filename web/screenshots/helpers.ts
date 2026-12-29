// Shared by the pictures of the documentation: a fresh program in a known state, and nothing from outside.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { api, expect, relaunch, test as base } from "../e2e/app";

/** Only the program on this machine may be asked; anything else fails the picture. */
export const test = base.extend({
  context: async ({ context }, use) => {
    const outside: string[] = [];
    await context.route(
      (url) => url.protocol.startsWith("http") && url.hostname !== "127.0.0.1",
      (route) => {
        outside.push(route.request().url());
        return route.abort();
      },
    );
    await use(context);
    expect(outside).toEqual([]);
  },
});
export { api, expect };

export interface Setup {
  layout?: "analyse" | "openings" | "train" | "practise";
  theme?: "light" | "dark" | "lucena";
  language?: "en" | "de";
  /** Positions on the boards: the moves of the game and how many of them are played. */
  boards?: Record<number, { pgn: string; ply: number }>;
  /** Imports the invented games. */
  games?: boolean;
  files?: boolean;
  firstStart?: boolean;
}

export const ownGames = () => readFile(join(import.meta.dirname, "games.pgn"), "utf8");

async function importGames(page: Page) {
  // The folder for the user's games that every installation has.
  const folders = (await api.get(page, "/collections")) as { id: number; name: string }[];
  const id = folders.find((f) => f.name === "My games")?.id;
  expect(id).toBeDefined();
  const { job } = await api.post(page, `/import?collection=${id}&keepDuplicates=false`, await ownGames());
  await expect.poll(async () => (await api.get(page, `/jobs/${job}`)).done).toBe(true);
}

/** Prepares the stored workspace and opens the program. */
export async function open(page: Page, url: string, setup: Setup = {}) {
  await page.goto(url);
  if (!setup.firstStart) await api.put(page, "/settings/tour", '"seen"');
  if (setup.games) await importGames(page);
  let workspace: unknown;
  if (!setup.firstStart || setup.boards) {
    const boards = setup.boards && {
      ...Object.fromEntries([1, 2, 3, 4].map((n) => [n, { pgn: "*", path: [], flipped: false, dirty: false }])),
      ...Object.fromEntries(Object.entries(setup.boards).map(([n, b]) => [n, { pgn: b.pgn, path: Array<number>(b.ply).fill(0), flipped: false, dirty: false }])),
    };
    const layouts = ["analyse", "openings", "train", "practise"].map((id) => ({ id, template: id }));
    // Without boards the program puts its own samples on them.
    if (boards || setup.theme || setup.language || setup.layout || setup.files === false) {
      workspace = {
        version: 8,
        layouts,
        active: setup.layout ?? "analyse",
        theme: setup.theme ?? "light",
        language: setup.language ?? "en",
        files: { open: setup.files !== false, width: 300 },
        boards: boards ?? {},
        activeBoard: setup.layout === "practise" ? 4 : 1,
      };
    }
  }
  if (workspace) await relaunch(page, workspace);
  else await page.reload();
  await expect(page.locator("cg-board, [data-window]").first()).toBeVisible();
}

export const tab = (page: Page, name: string | RegExp) => page.locator("[data-tour=tab]", { hasText: name });
/** A place in the layout with its tabs and the window in front. */
export const group = (page: Page, name: string | RegExp) => page.locator(".dv-groupview").filter({ has: tab(page, name) });

/** Waits until fonts and animations are done, then takes the picture without pointer and focus. `focus` keeps what is only open while one types. */
export async function shot(target: Page | Locator, name: string, focus = false) {
  const page = "goto" in target ? target : target.page();
  await page.mouse.move(0, 0);
  await page.evaluate(async (keep) => {
    if (!keep) (document.activeElement as HTMLElement | null)?.blur();
    await document.fonts.ready;
  }, focus);
  await page.waitForTimeout(700);
  const dir = process.env.LUCENA_SCREENSHOTS;
  if (!dir) throw new Error("LUCENA_SCREENSHOTS is not set; use `nix run .#screenshots`");
  await target.screenshot({ path: join(dir, `${name}.png`), animations: "disabled", caret: "hide" });
}
