// The optional account: signing in, and when this device is synchronised. Without an entry in /config.json nothing of it
// is there.
import type { Key } from "@/lib/i18n";
import { api } from "@/lib/api";
import { openDialog, state } from "@/lib/state";
import { createStore } from "@/lib/store";
import { session } from "@/workspace/session";
import { arrived } from "./arrived";
import * as device from "./local";
import { CloudError, STORAGE } from "./error";
import type { Config, Connected, Provider, Usage, User } from "./remote";
import { FullError, type Outcome, synchronise } from "./sync";

interface Cloud {
  /** Where the data goes; missing if this installation has no accounts. */
  host?: string;
  /** Whether signing in by e-mail is offered, and the other ways. */
  email: boolean;
  providers: Provider[];
  user: User | null;
  running: boolean;
  /** Items of the running round, for a sign of life. */
  moved: number;
  /** Unix time in ms. */
  last: number | null;
  error: Key | null;
  /** The data on this device belongs to this account, and somebody has to decide. */
  other: { email: string; pending: number } | null;
  /** The user has come back from the e-mail and chooses a new password. */
  recovering: boolean;
  /** Games and repertoires that exist twice since the start, because they were changed on two devices. */
  copies: number;
  /** How full the account is. */
  usage: Usage | null;
}
export const cloud = createStore<Cloud>({ email: true, providers: [], user: null, running: false, moved: 0, last: null, error: null, other: null, recovering: false, copies: 0, usage: null });

const SOON = 2_500;
/** How often the database is asked for changes, and the cloud. */
const LOOK = 10_000;
const PULL = 5 * 60_000;
/** Coming back to the page is no reason for a round if the last one was just now. */
const FRESH = 30_000;
const LAST = "lucena-synchronised";

type Message = { type: "outcome"; outcome: Outcome } | { type: "status"; last: number | null; error: Key | null } | { type: "leave" } | { type: "reload" };
let channel: BroadcastChannel | undefined;
const tell = (message: Message) => channel?.postMessage(message);

let config: Config | undefined;
let connected: Connected | undefined;

/** Loads the part that talks to Supabase on first use. */
async function client(): Promise<Connected> {
  if (connected) return connected;
  if (!config) throw new CloudError("cloud.error.other");
  const { connect } = await import("./remote");
  connected ??= connect(config, (event, user) => {
    const before = cloud.get().user;
    cloud.set({ user });
    if (event === "PASSWORD_RECOVERY") {
      cloud.set({ recovering: true });
      openDialog({ type: "cloud" });
    }
    if (user && user.id !== before?.id) soon(0);
    // Also comes at the start with nobody signed in. What went wrong with a link has to stay then.
    if (user?.id !== before?.id) refused = 0;
    if (!user && before) cloud.set({ error: null, other: null, usage: null });
  });
  return connected;
}

const words = (e: unknown): Key => {
  if (e instanceof CloudError) return e.key;
  if (e instanceof FullError) return "cloud.error.full";
  console.error(e);
  return "cloud.error.other";
};

// ---- Rounds ----

let timer: ReturnType<typeof setTimeout> | undefined;
let attempted = 0;
export function soon(delay = SOON) {
  if (!cloud.get().user) return;
  clearTimeout(timer);
  timer = setTimeout(() => void round(), delay);
}

/** When the account had no room for a batch the last time. Until some time has passed, batches are not sent in vain. */
let refused = 0;

let current: Promise<void> | undefined;
/** Synchronises now. Of several tabs one works at a time. `anew` also tries what did not fit a moment ago. */
export function round(anew = false): Promise<void> {
  clearTimeout(timer);
  if (anew) refused = 0;
  return (current ??= navigator.locks.request("lucena-sync", work).finally(() => (current = undefined)));
}

async function work() {
  const { user } = cloud.get();
  if (!user || cloud.get().other) return;
  attempted = Date.now();
  cloud.set({ running: true, moved: 0 });
  try {
    const known = await device.status();
    if (known.user && known.user !== user.id) {
      cloud.set({ other: { email: known.email ?? "", pending: known.pending } });
      return;
    }
    if (!known.user) await device.link(user.id, user.email);
    const { remote } = await client();
    const report = async (outcome: Outcome) => {
      if (outcome.copies) cloud.set((s) => ({ copies: s.copies + outcome.copies }));
      if (outcome.changed || outcome.books || outcome.settings.length || outcome.games.length || outcome.removed.length) {
        tell({ type: "outcome", outcome });
        await arrived(outcome);
      }
    };
    await synchronise(device.local(user.id), remote, report, (n) => cloud.set((s) => ({ moved: s.moved + n })), Date.now() - refused < PULL);
    refused = 0;
    done(Date.now(), null);
  } catch (e) {
    if (e instanceof FullError && Date.now() - refused >= PULL) refused = Date.now();
    done(cloud.get().last, words(e));
  } finally {
    cloud.set({ running: false });
  }
  await measure();
}

/** Asks how full the account is. Without an answer the interface says nothing about it. */
export async function measure() {
  if (!cloud.get().user || cloud.get().other) return;
  const usage = await client().then((c) => c.usage()).catch(() => undefined);
  if (usage !== undefined && cloud.get().user) cloud.set({ usage });
}

function done(last: number | null, error: Key | null) {
  if (last) localStorage.setItem(LAST, String(last));
  cloud.set({ last, error });
  tell({ type: "status", last, error });
}

function watch() {
  let { revision } = state.get();
  state.subscribe(() => {
    if (state.get().revision === revision) return;
    ({ revision } = state.get());
    soon();
  });
  const visible = () => document.visibilityState === "visible";
  const back = () => visible() && Date.now() - attempted > FRESH && soon(0);
  // Settings, repertoires and reviews are saved in many places; the database knows about all of them.
  setInterval(() => {
    const { user, running, other, error } = cloud.get();
    if (!user || running || other || !visible() || (error && Date.now() - attempted < 6 * LOOK)) return;
    if (Date.now() - attempted > PULL) return soon(0);
    device.status().then((s) => s.pending > 0 && soon(0), () => undefined);
  }, LOOK);
  window.addEventListener("focus", back);
  window.addEventListener("online", () => soon(0));
  document.addEventListener("visibilitychange", () => {
    if (visible()) return back();
    // Perhaps the user goes on at another device.
    if (cloud.get().user) device.status().then((s) => s.pending > 0 && soon(0), () => undefined);
  });
}

// ---- Start ----

async function read(): Promise<Config | undefined> {
  const response = await fetch("/config.json");
  if (!response.ok) return undefined;
  const { supabase } = (await response.json()) as { supabase?: Config };
  return supabase?.url && supabase.key ? supabase : undefined;
}

let started = false;
/** Looks once whether there are accounts here, and signs in again who was signed in the last time. */
export async function startCloud() {
  if (started) return;
  started = true;
  config = await read().catch(() => undefined);
  if (!config) return;
  const ways = config.providers ?? ["email"];
  cloud.set({ host: new URL(config.url).host, email: ways.includes("email"), providers: ways.filter((way) => way !== "email"), last: Number(localStorage.getItem(LAST)) || null });
  channel = new BroadcastChannel("lucena-cloud");
  channel.onmessage = ({ data }: MessageEvent<Message>) => {
    if (data.type === "outcome") void arrived(data.outcome).catch(() => undefined);
    else if (data.type === "status") cloud.set({ last: data.last, error: data.error, other: null });
    else if (data.type === "leave") session.set({ loaded: false });
    else location.reload();
  };
  watch();
  // A link in an e-mail or another way to sign in leads back here with a code or with the reason why there is none.
  const { searchParams, hash } = new URL(location.href);
  const answer = (name: string) => searchParams.get(name) ?? new URLSearchParams(hash.slice(1)).get(name);
  const back = ["code", "error", "error_code"].some((name) => answer(name) !== null);
  // An expired link is "access_denied" as well, but has a code of its own.
  const cancelled = answer("error") === "access_denied" && [null, "access_denied"].includes(answer("error_code"));
  if (!back && !localStorage.getItem(STORAGE)) return;
  try {
    await (await client()).ready();
  } catch (e) {
    cloud.set({ error: words(e) });
  }
  if (!back) return;
  if (cancelled) cloud.set({ error: "cloud.error.cancelled" });
  history.replaceState(null, "", location.pathname);
  if (cloud.get().error || cloud.get().user) openDialog({ type: "cloud" });
}

// ---- What the dialog does ----

export const signIn = async (email: string, password: string) => {
  cloud.set({ error: null });
  await (await client()).signIn(email, password);
};
export async function signInWith(provider: Provider) {
  cloud.set({ error: null });
  await (await client()).signInWith(provider);
}
export const signUp = async (email: string, password: string) => (await client()).signUp(email, password);
export const forgotten = async (email: string) => (await client()).forgotten(email);
export async function setPassword(password: string) {
  await (await client()).setPassword(password);
  cloud.set({ recovering: false });
}

export const pending = async () => (await device.status()).pending;

/** With `remove`, nothing of the account stays on this device. */
export async function signOut(remove: boolean) {
  clearTimeout(timer);
  await current;
  await (await client()).signOut();
  if (remove) await wipe();
}

/** Deletes the account and everything in the cloud. The data on this device stays. */
export async function deleteAccount() {
  clearTimeout(timer);
  await current;
  const { remove, signOut: leave } = await client();
  await remove();
  await leave();
  await device.unlink();
  localStorage.removeItem(LAST);
  cloud.set({ last: null });
}

/** Another account than the last time: its data is added to that on this device, or takes its place. */
export async function decide(how: "merge" | "replace") {
  const { user } = cloud.get();
  if (!user) return;
  if (how === "replace") return wipe();
  await device.link(user.id, user.email, true);
  cloud.set({ other: null });
  await round();
}

const pause = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

/** Empties the database of this device and starts the page again. */
async function wipe() {
  // From now on no tab saves its boards any more, and what was about to be saved is through.
  tell({ type: "leave" });
  session.set({ loaded: false });
  await pause(1500);
  try {
    await device.clear();
    for (const folder of await api.collections("online")) await api.deleteCollection(folder.id, "online");
    localStorage.removeItem(LAST);
  } finally {
    tell({ type: "reload" });
    location.reload();
  }
}
