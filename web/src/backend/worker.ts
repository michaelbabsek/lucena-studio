// Holds the storage. The files of the databases can only be open once, so of several tabs the worker of one does all the
// work, and the others hand their questions on to it. When its tab is closed, the next one takes over.
import { startUci } from "@/engines/uci";
import init, { type Backend, open, type Session } from "./pkg/lucena.js";
import type { Ask, Loading, Say } from "./messages";
import { failure, Queue, Relay } from "./relay";

interface Reference {
  id: string;
  name: string;
  size: number;
  version: string;
}

const tab = crypto.randomUUID();
const channel = new BroadcastChannel("lucena");
const page = (say: Say) => postMessage(say);
const relay = new Relay(tab, (message) => channel.postMessage(message), page);
channel.onmessage = ({ data }) => relay.hear(data);
onmessage = ({ data }: MessageEvent<Ask>) => relay.ask(data);

// The others see by this lock whether this tab is still there.
void navigator.locks.request(`lucena-tab-${tab}`, () => new Promise(() => {}));
relay.hello();
void navigator.locks.request("lucena-storage", async () => {
  const owner = new Owner();
  relay.own((from, ask) => owner.take(from, ask));
  await new Promise(() => {});
});

const text = async (path: string) => {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path} is missing (${response.status})`);
  return response.text();
};

/** The storage of the page before may need a moment to close its files. */
async function begin(): Promise<Backend> {
  const [engines, ...openings] = await Promise.all([text("/data/engines.json"), ...["a", "b", "c", "d", "e"].map((l) => text(`/data/openings/${l}.tsv`)), init()]);
  // Every Stockfish takes about 330 MB, and more than four were no faster. The page needs a core as well.
  const { deviceMemory = 8 } = navigator as Navigator & { deviceMemory?: number };
  const workers = Math.min(deviceMemory > 4 ? 4 : 2, Math.max(1, Math.floor(navigator.hardwareConcurrency / 2)));
  for (let attempt = 1; ; attempt++) {
    try {
      return await open(engines as string, openings.slice(0, 5) as string[], workers, startUci);
    } catch (e) {
      if (attempt === 10) throw e;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
}

const files = new FileReaderSync();
const reader = (file: Blob) => (at: number, length: number) => new Uint8Array(files.readAsArrayBuffer(file.slice(at, at + length)));

/** The work for all tabs. */
class Owner {
  private ready = begin();
  private failed = false;
  private readonly queue = new Queue();
  private readonly numbers = new Map<string, number>();
  private readonly sessions = new Map<string, { session?: Session; early: string[] }>();
  private readonly watched = new Set<string>();
  private next = 1;

  constructor() {
    this.start();
  }

  /** After a failure the next question tries again. */
  private start(): void {
    this.failed = false;
    this.ready.then(
      (db) => void this.references(db).catch((e: unknown) => console.error(e)),
      () => (this.failed = true),
    );
  }

  private db(): Promise<Backend> {
    if (this.failed) {
      this.ready = begin();
      this.start();
    }
    return this.ready;
  }

  take(from: string, ask: Ask): void {
    const key = `${from} ${ask.id}`;
    this.watch(from);
    if (ask.type === "request") this.queue.add(key, () => void this.request(from, key, ask));
    else if (ask.type === "cancel") {
      this.queue.drop(key);
      const number = this.numbers.get(key);
      if (number) void this.ready.then((db) => db.cancel(number));
    } else if (ask.type === "connect") void this.connect(from, key, ask);
    else if (ask.type === "send") {
      const known = this.sessions.get(key);
      if (known?.session) known.session.send(ask.text);
      else known?.early.push(ask.text);
    } else this.close(key);
  }

  private async request(from: string, key: string, { id, method, path, body }: Ask & { type: "request" }): Promise<void> {
    const answer = (status: number, kind: string, content: Uint8Array<ArrayBuffer> | Blob) => relay.say(from, { type: "response", id, status, kind, body: content });
    const number = this.next++;
    this.numbers.set(key, number);
    try {
      const db = await this.db();
      const [route, query = ""] = path.split("?", 2);
      if (route === "/import") {
        const file = new Blob([body ?? ""]);
        const { status, kind, body: content } = db.import(query, file.size, reader(file));
        answer(status, kind, content as Uint8Array<ArrayBuffer>);
      } else if (route === "/backup") answer(200, "application/vnd.sqlite3", await backup(db, query === "source=online"));
      else if (route === "/restore" && method === "DELETE") {
        db.keep_own();
        answer(204, "", new Uint8Array());
      } else if (route === "/restore") {
        const file = new Blob([body ?? ""]);
        await db.restore(query === "source=online", file.size, reader(file));
        answer(204, "", new Uint8Array());
      } else if (route === "/restart") relay.all({ type: "reload" });
      else {
        const bytes = body === undefined ? undefined : new Uint8Array(await new Blob([body]).arrayBuffer());
        const result = await db.handle(number, method, path, bytes);
        if (result) answer(result.status, result.kind, result.body as Uint8Array<ArrayBuffer>);
      }
    } catch (e) {
      console.error(e);
      relay.say(from, failure(id, 503, e instanceof Error ? e.message : String(e)));
    } finally {
      this.numbers.delete(key);
    }
  }

  private async connect(from: string, key: string, { id, path }: Ask & { type: "connect" }): Promise<void> {
    const entry: { session?: Session; early: string[] } = { early: [] };
    this.sessions.set(key, entry);
    try {
      const db = await this.db();
      if (this.sessions.get(key) !== entry) return;
      entry.session = db.session(
        path,
        (said: string) => relay.say(from, { type: "text", id, text: said }),
        () => {
          this.close(key);
          relay.say(from, { type: "closed", id });
        },
      );
      for (const early of entry.early) entry.session.send(early);
    } catch {
      this.sessions.delete(key);
      relay.say(from, { type: "closed", id });
    }
  }

  private close(key: string): void {
    const session = this.sessions.get(key)?.session;
    this.sessions.delete(key);
    session?.free();
  }

  /** Ends the work for a tab that was closed. */
  private watch(from: string): void {
    if (from === tab || this.watched.has(from)) return;
    this.watched.add(from);
    void navigator.locks.request(`lucena-tab-${from}`, () => {
      this.watched.delete(from);
      for (const key of [...this.sessions.keys()]) if (key.startsWith(`${from} `)) this.close(key);
    });
  }

  /** Opens the reference databases, and fetches those that are missing or have a new version. */
  private async references(db: Backend): Promise<void> {
    const list = JSON.parse(await text("/data/references/index.json")) as Reference[];
    db.tidy(list.map(({ id, version }) => `${id}-${version}`));
    const missing = list.filter(({ id, version }) => !db.has(id, version));
    const loading: Loading[] = missing.map(({ id, name }) => ({ id, name, share: 0 }));
    relay.all({ type: "references", loading: [...loading] });
    for (const reference of missing) {
      const state = loading.find(({ id }) => id === reference.id);
      try {
        await fetchReference(db, reference, (share) => {
          if (state && (share === 1 || share - state.share >= 0.01)) {
            state.share = share;
            relay.all({ type: "references", loading: [...loading] });
          }
        });
      } catch (e) {
        console.error(e);
      }
      loading.splice(0, 1);
      relay.all({ type: "references", loading: [...loading] });
    }
  }
}

/** Writes a download to a file of its own first, so that the database never has to be in memory. */
async function intoFile<T>(name: string, use: (file: FileSystemSyncAccessHandle) => Promise<T>): Promise<T> {
  const folder = await navigator.storage.getDirectory();
  const file = await (await folder.getFileHandle(name, { create: true })).createSyncAccessHandle();
  try {
    file.truncate(0);
    return await use(file);
  } finally {
    file.close();
    await folder.removeEntry(name);
  }
}

const fetchReference = (db: Backend, { id, version, size }: Reference, progress: (share: number) => void) =>
  intoFile("reference.part", async (file) => {
    const response = await fetch(`/data/references/${encodeURIComponent(id)}.sqlite`);
    if (!response.ok || !response.body) throw new Error(`${id}: ${response.status}`);
    let at = 0;
    for (const stream = response.body.getReader(); ; ) {
      const { done, value } = await stream.read();
      if (done) break;
      at += file.write(value, { at });
      progress(at / size);
    }
    if (at !== size) throw new Error(`${id}: the download is incomplete`);
    await db.keep(id, version, size, (from: number, length: number) => {
      const bytes = new Uint8Array(Math.min(length, size - from));
      file.read(bytes, { at: from });
      return bytes;
    });
  });

/** The own database as a file, or the one with the games from other accounts. */
async function backup(db: Backend, online: boolean): Promise<Blob> {
  const pieces: Blob[] = [];
  await db.backup(online, (piece: Uint8Array<ArrayBuffer>) => void pieces.push(new Blob([piece])));
  return new Blob(pieces, { type: "application/vnd.sqlite3" });
}
