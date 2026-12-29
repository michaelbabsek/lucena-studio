import type { Analyse, Answer, Question, Start } from "../session";
import { Network } from "./network";
import { Search } from "./search";

// Lc0 in the browser, as an engine that `session.ts` can talk to.

const post = (answer: Answer) => self.postMessage(answer);
const fail = (e: unknown) => post({ type: "error", message: e instanceof Error ? e.message : String(e) });

let search: Search | null = null;
let device = "";
/** The latest question. While the network loads it waits here. */
let current: Analyse | null = null;

self.onmessage = ({ data }: MessageEvent<Start | Question>) => {
  if (data.type === "start") void load(data.network);
  else if (data.type === "analyse") {
    current = data;
    if (search) void answer(search, data);
  } else {
    // Without a search there is nothing that could end by itself.
    if (current && !search) post({ type: "done", id: current.id });
    current = null;
    search?.stop();
  }
};

async function load(url: string): Promise<void> {
  try {
    let told = -1;
    const network = await Network.load(url, (share) => {
      if (share < 1 && share - told < 0.01) return;
      told = share;
      post({ type: "loading", share });
    });
    device = network.device;
    // Half a gigabyte holds about two million positions; small devices get less.
    const { deviceMemory = 8 } = navigator as { deviceMemory?: number };
    search = new Search(network, { memory: Math.min(512, deviceMemory * 64) * 2 ** 20 });
    if (current) void answer(search, current);
  } catch (e) {
    fail(e);
  }
}

async function answer(search: Search, { id, start, moves, lines, depth, clock, time }: Analyse): Promise<void> {
  post({ type: "started", id, threads: 1, device });
  try {
    await search.analyse({ start, moves, lines, depth: clock ? undefined : depth, clock, time }, (lines) => post({ type: "info", id, lines }));
    post({ type: "done", id });
  } catch (e) {
    fail(e);
  }
}
