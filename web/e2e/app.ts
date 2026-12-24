import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Page, test as base, expect } from "@playwright/test";

/** Starts the program on a free port with its own empty data folder. */
async function start(): Promise<{ url: string; stop: () => Promise<void> }> {
  const bin = process.env.LUCENA_BIN;
  if (!bin) throw new Error("LUCENA_BIN is not set; use `nix run .#e2e`");
  const data = await mkdtemp(join(tmpdir(), "lucena-e2e-"));
  const child: ChildProcess = spawn(bin, ["--port", "0", "--data", data], { stdio: ["ignore", "pipe", "inherit"] });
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
      await rm(data, { recursive: true, force: true });
    },
  };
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
    // The tour of the first start would cover the windows.
    await page.request.put(`${url}/api/settings/tour`, { data: '"seen"', headers: { "content-type": "application/json", origin: url } });
    await page.goto(url);
    await use(page);
    expect(errors).toEqual([]);
  },
});
export { expect };

export const openLayout = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Layouts" }).getByRole("button", { name: new RegExp(`^${name}`) }).click();
