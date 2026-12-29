import { readFile } from "node:fs/promises";
import { type ChildProcess, spawn } from "node:child_process";
import { type Page, test as base, expect } from "@playwright/test";

/** Without accounts, whatever `.env` or the shell say: a test must never reach a real Supabase project. */
const NO_CLOUD = { LUCENA_SUPABASE_URL: "", LUCENA_SUPABASE_KEY: "", LUCENA_SUPABASE_PROVIDERS: "", ...Object.fromEntries(["NAME", "ADDRESS", "EMAIL", "SOURCE", "PHONE", "VAT", "BUSINESS_ID"].map((name) => [`LUCENA_LEGAL_${name}`, ""])) };

/** Starts the local host of the page on a free port. What a test stores is in its own browser profile. */
export async function start(cloud: typeof NO_CLOUD = NO_CLOUD): Promise<{ url: string; stop: () => Promise<void> }> {
  const bin = process.env.LUCENA_BIN;
  if (!bin) throw new Error("LUCENA_BIN is not set; use `nix run .#e2e`");
  const child: ChildProcess = spawn(bin, ["--port", "0"], { env: { ...process.env, ...cloud }, stdio: ["ignore", "pipe", "inherit"] });
  const url = await new Promise<string>((resolve, reject) => {
    let out = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      const found = /http:\/\/127\.0\.0\.1:\d+/.exec(out);
      if (found) resolve(found[0]);
    });
    child.on("exit", (code) => reject(new Error(`the program ended with code ${code}`)));
  });
  return {
    url,
    stop: async () => {
      const gone = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGINT");
      await gone;
    },
  };
}

interface Reply {
  status: number;
  text: string;
}
const ask = (page: Page, method: string, path: string, body?: string): Promise<Reply> =>
  page.evaluate(
    async ([method, path, body]) => {
      const response = await window.lucena.backend(path as string, { method, body });
      return { status: response.status, text: await response.text() };
    },
    [method, path, body] as const,
  );
const sent = async (page: Page, method: string, path: string, data: unknown): Promise<string> => {
  const { status, text } = await ask(page, method, path, typeof data === "string" ? data : JSON.stringify(data));
  if (status >= 400) throw new Error(`${method} ${path}: ${status} ${text}`);
  return text;
};
/** Asks the storage of a page directly. */
export const api = {
  get: async (page: Page, path: string): Promise<any> => JSON.parse((await ask(page, "GET", path)).text),
  text: async (page: Page, path: string) => (await ask(page, "GET", path)).text,
  /** `data` is JSON, or text as it is. */
  put: (page: Page, path: string, data: unknown) => sent(page, "PUT", path, data),
  post: async (page: Page, path: string, data: unknown) => JSON.parse(await sent(page, "POST", path, data)),
};

/** Opens the page as somebody who knows the tour, which would cover the windows. */
export async function begin(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await api.put(page, "/settings/tour", '"seen"');
  await page.reload();
}

/** Starts the page again with another workspace. It has to be at rest, or it would save its own over it. */
export async function relaunch(page: Page, workspace: unknown): Promise<void> {
  await page.waitForTimeout(1000);
  await api.put(page, "/settings/workspace", workspace);
  await page.reload();
}

/** `app` is a page on a fresh program; browser errors fail the test. */
export const test = base.extend<{ app: Page; url: string }>({
  url: async ({}, use) => {
    const program = await start();
    await use(program.url);
    await program.stop();
  },
  app: async ({ page, url }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await begin(page, url);
    await use(page);
    expect(errors).toEqual([]);
  },
});
export { expect };

/** Stores a few famous games among the user's own and shows Kasparov – Topalov on the first board. */
export async function famous(page: Page): Promise<void> {
  const folder = (await api.get(page, "/collections"))[0].id;
  await api.post(page, `/import?collection=${folder}`, await readFile("e2e/famous.pgn", "utf8"));
  await expect.poll(async () => (await api.get(page, "/games")).total).toBe(12);
  await page.reload();
  await page.getByRole("listbox", { name: /^Files:/ }).getByRole("option", { name: /Kasparov.*Topalov/ }).click();
  await expect(page.locator("[data-tour=tab]", { hasText: "Kasparov – Topalov" })).toBeVisible();
}

export const openLayout = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Layouts" }).getByRole("button", { name: new RegExp(`^${name}`) }).click();
