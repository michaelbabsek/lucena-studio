import { randomUUID } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { api, begin, expect, start, test as base } from "./app";

// Two devices are two browser profiles. Only against the local Supabase, see docs/development/cloud.md.
const { LUCENA_TEST_SUPABASE_URL: supabase = "", LUCENA_TEST_SUPABASE_KEY: key = "", LUCENA_TEST_MAIL_URL: mail = "http://127.0.0.1:54324" } = process.env;
if (supabase && !["127.0.0.1", "localhost"].includes(new URL(supabase).hostname)) throw new Error("LUCENA_TEST_SUPABASE_URL has to be a local Supabase");

const test = base.extend({
  url: async ({}, use) => {
    const program = await start({ LUCENA_SUPABASE_URL: supabase, LUCENA_SUPABASE_KEY: key, LUCENA_SUPABASE_PROVIDERS: "email,google,custom:lichess" });
    await use(program.url);
    await program.stop();
  },
});
test.skip(!supabase || !key, "LUCENA_TEST_SUPABASE_URL and LUCENA_TEST_SUPABASE_KEY are not set");

const PASSWORD = "correct horse battery";
const address = () => `${randomUUID()}@example.com`;

async function device(browser: Browser, url: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await begin(page, url);
  return page;
}

const dialog = (page: Page) => page.getByRole("dialog");
const press = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true }).click();
const account = (page: Page) => page.getByRole("button", { name: "Account and synchronisation" }).click();
const close = (page: Page) => dialog(page).getByRole("button", { name: "Close", exact: true }).first().click();

async function fill(page: Page, email: string, password: string) {
  await dialog(page).getByLabel("E-mail address").fill(email);
  await dialog(page).getByLabel("Password", { exact: true }).fill(password);
}
async function signUp(page: Page, email: string) {
  await account(page);
  await press(page, "Create one");
  await fill(page, email, PASSWORD);
  await press(page, "Create account");
  await expect(dialog(page).getByRole("status")).toContainText("Last synchronised");
  await close(page);
}
async function signIn(page: Page, email: string, password = PASSWORD) {
  await account(page);
  await fill(page, email, password);
  await press(page, "Sign in");
}
async function signedIn(page: Page, email: string) {
  await signIn(page, email);
  await expect(dialog(page).getByRole("status")).toContainText("Last synchronised");
  await close(page);
}
/** The button waits by itself for a round that runs already. */
async function synchronise(page: Page) {
  await account(page);
  await press(page, "Synchronise now");
  await close(page);
}
const pending = async (page: Page) => (await api.get(page, "/sync/state")).pending as number;
async function send(page: Page) {
  await synchronise(page);
  await expect.poll(() => pending(page)).toBe(0);
}

const pgn = (moves: string) => `[White "Anderssen, Adolf"]\n[Black "Kieseritzky, Lionel"]\n[Date "1851.06.21"]\n[Result "1-0"]\n\n${moves} 1-0\n`;
interface Row {
  id: number;
}
const games = async (page: Page): Promise<string[]> => {
  const { games } = (await api.get(page, "/games?source=mine&sort=date&descending=false&limit=50&offset=0")) as { games: Row[] };
  return (await Promise.all(games.map(({ id }) => api.text(page, `/games/mine/${id}/pgn`)))).sort();
};
const folders = async (page: Page) => ((await api.get(page, "/collections?source=mine")) as { name: string }[]).map((c) => c.name);

test("games reach the other device, and changes on both are kept", async ({ browser, url }) => {
  const email = address();
  const first = await device(browser, url);
  const { id: collection } = await api.post(first, "/collections", { name: "London 1851" });
  const { id } = await api.post(first, "/games", { collection, pgn: pgn("1. e4 e5 2. f4 exf4") });
  await signUp(first, email);
  await send(first);

  const second = await device(browser, url);
  await signedIn(second, email);
  await expect.poll(() => folders(second)).toContain("London 1851");
  await expect.poll(() => games(second)).toHaveLength(1);
  expect((await games(second))[0]).toContain("2. f4 exf4");

  // Both change the same game while the second one has no internet.
  await second.context().setOffline(true);
  const { games: rows } = (await api.get(second, "/games?source=mine&sort=date&descending=false&limit=50&offset=0")) as { games: Row[] };
  await api.put(second, `/games/${rows[0]!.id}`, { pgn: pgn("1. e4 e5 2. f4 exf4 3. Nf3") });
  await api.put(first, `/games/${id}`, { pgn: pgn("1. e4 e5 2. f4 exf4 3. Bc4") });
  await send(first);
  await second.context().setOffline(false);
  await synchronise(second);
  await expect.poll(() => games(second)).toHaveLength(2);
  await expect.poll(() => pending(second)).toBe(0);
  await synchronise(first);
  await expect.poll(() => games(first)).toHaveLength(2);
  const both = await games(first);
  expect(both.join()).toContain("3. Bc4");
  expect(both.join()).toContain("3. Nf3");
  expect(await games(second)).toEqual(both);

  // A deletion travels as well.
  await api.post(first, "/games/delete", { ids: [id] });
  await send(first);
  await synchronise(second);
  await expect.poll(() => games(second)).toHaveLength(1);
});

test("signing out can empty the device, and the account brings everything back", async ({ browser, url }) => {
  const email = address();
  const page = await device(browser, url);
  await api.post(page, "/collections", { name: "Hastings 1895" });
  await signUp(page, email);
  await send(page);

  await account(page);
  await press(page, "Sign out");
  await dialog(page).getByLabel("Remove it from this device").check();
  const again = page.waitForEvent("load");
  await press(page, "Sign out");
  await again;
  expect(await folders(page)).not.toContain("Hastings 1895");

  await signIn(page, email, "not the password");
  await expect(dialog(page).getByRole("alert")).toHaveText("The e-mail address or the password is wrong.");
  await close(page);
  await signedIn(page, email);
  await expect.poll(() => folders(page)).toContain("Hastings 1895");
});

test("another account gets nothing unasked, and a deleted one is gone", async ({ browser, url }) => {
  const [anna, berta] = [address(), address()];
  const page = await device(browser, url);
  await api.post(page, "/collections", { name: "Anna's games" });
  await signUp(page, anna);
  await send(page);
  await account(page);
  await press(page, "Sign out");
  await press(page, "Sign out");
  await expect(dialog(page)).toBeHidden();
  expect(await folders(page)).toContain("Anna's games");

  const other = await device(browser, url);
  await signUp(other, berta);
  expect(await folders(other)).not.toContain("Anna's games");

  await signIn(page, berta);
  await expect(dialog(page)).toContainText(`belongs to ${anna}`);
  await press(page, "Cancel and sign out");
  await expect(dialog(page)).toBeHidden();
  await synchronise(other);
  await expect.poll(() => pending(other)).toBe(0);
  expect(await folders(other)).not.toContain("Anna's games");

  await signedIn(page, anna);
  await account(page);
  await press(page, "Delete account");
  await press(page, "Delete for good");
  await expect(dialog(page)).toBeHidden();
  expect(await folders(page)).toContain("Anna's games");
  await signIn(page, anna);
  await expect(dialog(page).getByRole("alert")).toHaveText("The e-mail address or the password is wrong.");
});

test("a forgotten password is replaced through the e-mail", async ({ browser, url }) => {
  const email = address();
  await signUp(await device(browser, url), email);

  const page = await device(browser, url);
  await account(page);
  await press(page, "Forgot your password?");
  await dialog(page).getByLabel("E-mail address").fill(email);
  await press(page, "Send e-mail");
  await expect(dialog(page).getByRole("status")).toContainText("is on its way");

  const find = async (): Promise<string | undefined> => {
    const { messages } = await (await fetch(`${mail}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    return messages[0]?.ID;
  };
  await expect.poll(find).toBeTruthy();
  const { HTML } = await (await fetch(`${mail}/api/v1/message/${await find()}`)).json();
  await page.goto(/href="([^"]+)"/.exec(HTML)![1]!.replaceAll("&amp;", "&"));
  await dialog(page).getByLabel("New password", { exact: true }).fill("a new password 2");
  await press(page, "Save password");
  await expect(dialog(page).getByRole("status")).toContainText("Last synchronised");

  const third = await device(browser, url);
  await signIn(third, email, "a new password 2");
  await expect(dialog(third).getByRole("status")).toContainText("Last synchronised");
});

test("other ways to sign in lead to the provider, and cancelling leads back", async ({ browser, url }) => {
  const page = await device(browser, url);
  // The provider itself is not there: the answer is that of somebody who cancels.
  let asked = new URL(url);
  await page.route("**/auth/v1/authorize*", (route) => {
    asked = new URL(route.request().url());
    return route.fulfill({ status: 302, headers: { location: `${url}/?error=access_denied&error_description=cancelled` } });
  });
  await account(page);
  await expect(dialog(page).getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await expect(dialog(page).getByRole("button", { name: "Continue with Apple" })).toBeHidden();
  await press(page, "Continue with Lichess");
  await expect(dialog(page).getByRole("alert")).toHaveText("You have cancelled signing in.");
  expect(asked.origin).toBe(new URL(supabase).origin);
  expect(asked.searchParams.get("provider")).toBe("custom:lichess");
  expect(asked.searchParams.get("redirect_to")).toBe(url);
  expect(asked.searchParams.get("code_challenge")).toBeTruthy();
  expect(new URL(page.url()).search).toBe("");

  await page.goto(`${url}/?error=access_denied&error_code=otp_expired&error_description=expired`);
  await expect(dialog(page).getByRole("alert")).toContainText("This link has expired");
});

test("without e-mail there are only the other ways", async ({ browser }) => {
  const program = await start({ LUCENA_SUPABASE_URL: supabase, LUCENA_SUPABASE_KEY: key, LUCENA_SUPABASE_PROVIDERS: "google,custom:lichess" });
  const page = await device(browser, program.url);
  await page.goto(`${program.url}/?error=access_denied`);
  await expect(dialog(page).getByRole("alert")).toHaveText("You have cancelled signing in.");
  await expect(dialog(page).getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await expect(dialog(page).getByRole("textbox")).toHaveCount(0);
  await expect(dialog(page).getByRole("button", { name: "Create one" })).toHaveCount(0);
  await page.context().close();
  await program.stop();
});
