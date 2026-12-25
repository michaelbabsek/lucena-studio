// Shared by the pictures of the documentation: a fresh program in a known state, and nothing from outside.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, test as base } from "../e2e/app";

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
export { expect };

/** The invented player whose games the pictures show as "my games". */
export const ME = "Brenner, Falk";

export interface Setup {
  layout?: "analyse" | "prepare" | "three" | "train" | "practise";
  theme?: "light" | "dark";
  language?: "en" | "de";
  /** Positions on the boards: the moves of the game and how many of them are played. */
  boards?: Record<number, { pgn: string; ply: number }>;
  /** Imports the invented games and says who the user is. */
  games?: boolean;
  files?: boolean;
  firstStart?: boolean;
}

async function send<T>(page: Page, url: string, method: "PUT" | "POST", path: string, data: unknown, type = "application/json"): Promise<T> {
  const response = await page.request.fetch(`${url}/api${path}`, {
    method,
    data: typeof data === "string" && type !== "application/json" ? data : JSON.stringify(data),
    headers: { "content-type": type, origin: url },
  });
  expect(response.ok(), `${method} ${path}`).toBeTruthy();
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const ownGames = () => readFile(join(import.meta.dirname, "games.pgn"), "utf8");

async function importGames(page: Page, url: string) {
  // The folder for the user's games that every installation has.
  const folders = (await (await page.request.get(`${url}/api/collections`)).json()) as { id: number; name: string }[];
  const id = folders.find((f) => f.name === "My games")?.id;
  expect(id).toBeDefined();
  const { job } = await send<{ job: number }>(page, url, "POST", `/import?collection=${id}&keepDuplicates=false`, await ownGames(), "application/x-chess-pgn");
  await expect.poll(async () => (await (await page.request.get(`${url}/api/jobs/${job}`)).json()).done).toBe(true);
}

/** Prepares the stored workspace and opens the program. */
export async function open(page: Page, url: string, setup: Setup = {}) {
  if (!setup.firstStart) await send(page, url, "PUT", "/settings/tour", "seen");
  if (setup.games) {
    await importGames(page, url);
    await send(page, url, "PUT", "/settings/player", [ME]);
  }
  if (!setup.firstStart || setup.boards) {
    const boards = setup.boards && {
      ...Object.fromEntries([1, 2, 3, 4].map((n) => [n, { pgn: "*", path: [], flipped: false, dirty: false }])),
      ...Object.fromEntries(Object.entries(setup.boards).map(([n, b]) => [n, { pgn: b.pgn, path: Array<number>(b.ply).fill(0), flipped: false, dirty: false }])),
    };
    const layouts = ["analyse", "prepare", "three", "train", "practise"].map((id) => ({ id, template: id }));
    // Without boards the program puts its own samples on them.
    if (boards || setup.theme || setup.language || setup.layout || setup.files === false) {
      await send(page, url, "PUT", "/settings/workspace", {
        version: 3,
        layouts,
        active: setup.layout ?? "analyse",
        theme: setup.theme ?? "light",
        language: setup.language ?? "en",
        files: { open: setup.files !== false, width: 300 },
        boards: boards ?? {},
        activeBoard: setup.layout === "prepare" ? 2 : setup.layout === "practise" ? 4 : 1,
      });
    }
  }
  await page.goto(url);
  await expect(page.locator("cg-board, [data-window]").first()).toBeVisible();
}

export const tab = (page: Page, name: string | RegExp) => page.locator("[data-tour=tab]", { hasText: name });
/** A place in the layout with its tabs and the window in front. */
export const group = (page: Page, name: string | RegExp) => page.locator(".dv-groupview").filter({ has: tab(page, name) });

/** Waits until fonts and animations are done, then takes the picture without pointer and focus. */
export async function shot(target: Page | Locator, name: string) {
  const page = "goto" in target ? target : target.page();
  await page.mouse.move(0, 0);
  await page.evaluate(async () => {
    (document.activeElement as HTMLElement | null)?.blur();
    await document.fonts.ready;
  });
  await page.waitForTimeout(700);
  const dir = process.env.LUCENA_SCREENSHOTS;
  if (!dir) throw new Error("LUCENA_SCREENSHOTS is not set; use `nix run .#screenshots`");
  await target.screenshot({ path: join(dir, `${name}.png`), animations: "disabled", caret: "hide" });
}
