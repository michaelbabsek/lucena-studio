import { writeFile } from "node:fs/promises";
import { api, begin, expect, test } from "./app";

const names = async (page: Parameters<typeof api.get>[0], source = "mine") => ((await api.get(page, `/collections?source=${source}`)) as { name: string }[]).map((c) => c.name);

test("saves everything and restores it, or nothing if one file is broken", async ({ page, url }, info) => {
  await begin(page, url);
  await api.post(page, "/collections", { name: "Club championship" });
  await api.post(page, "/collections?source=online", { name: "Lichess: Example" });
  const menu = async (item: string) => {
    await page.getByRole("button", { name: "File", exact: true }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  const files: string[] = [];
  page.on("download", (d) => void d.saveAs(info.outputPath(d.suggestedFilename())).then(() => files.push(info.outputPath(d.suggestedFilename()))));
  await menu("Save a backup of everything");
  await expect.poll(() => files.length).toBe(2);
  const own = files.find((f) => !f.includes("online-")) as string;

  // Both are changed afterwards, so that the backup makes a difference.
  await api.post(page, "/collections", { name: "Later" });
  await api.post(page, "/collections?source=online", { name: "Lichess: Later" });

  // The first file is fine, the second is not. After the next start everything is as before.
  const broken = info.outputPath("online-broken.sqlite");
  await writeFile(broken, "not a database");
  await menu("Restore a backup…");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Choose file…").setInputFiles([own, broken]);
  await dialog.getByRole("button", { name: "Replace everything" }).click();
  await expect(dialog.getByRole("alert")).toContainText("online-broken.sqlite");
  await page.reload();
  expect(await names(page)).toContain("Later");

  await menu("Restore a backup…");
  await dialog.getByLabel("Choose file…").setInputFiles(files);
  const again = page.waitForEvent("load");
  await dialog.getByRole("button", { name: "Replace everything" }).click();
  await again;
  expect(await names(page)).toEqual(expect.arrayContaining(["Club championship"]));
  expect(await names(page)).not.toContain("Later");
  expect(await names(page, "online")).toEqual(["Lichess: Example"]);
});

test("several tabs share the games, also after the first one is closed", async ({ context, page, url }) => {
  await begin(page, url);
  const second = await context.newPage();
  await second.goto(url);
  await api.post(second, "/collections", { name: "From the second tab" });
  expect(await names(page)).toContain("From the second tab");
  await page.close();
  expect(await names(second)).toContain("From the second tab");
  await second.reload();
  expect(await names(second)).toContain("From the second tab");
});
