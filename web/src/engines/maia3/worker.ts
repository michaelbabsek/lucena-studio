// SPDX-License-Identifier: AGPL-3.0-only
// Runs a Maia 3 network in the browser: how likely people of a chosen strength play each move.
import type { Chance } from "@/lib/engine";
import { DEFAULT_ELO } from "@/lib/strength";
import { findAdapter } from "../gpu";
import type { Analyse, Answer, Question, Start } from "../session";
import { Checkpoint } from "./checkpoint";
import { download } from "./download";
import { type Graphics, openGraphics } from "./graphics";
import { readNetwork } from "./network";
import { Game } from "./position";

let address = "";
let graphics: Promise<Graphics> | null = null;
/** Every question counts, not only the last one. */
let queue = false;
/** Questions until they are answered or stopped. */
let waiting: Analyse[] = [];
/** So many positions go to the graphics processor together, fewer on a slow one. */
const MOST = 16;
let size = MOST;
/** So long one run may take, in milliseconds. */
const UNHURRIED = 1000;
/** Questions sent one after the other arrive one after the other; this lets them come together. */
const GATHER = 3;
let busy = false;
let started = false;

const post = (answer: Answer) => self.postMessage(answer);
const fail = (e: unknown) => post({ type: "error", message: e instanceof Error ? e.message : String(e) });

function load(): Promise<Graphics> {
  graphics ??= (async () => {
    // Before a large download.
    await findAdapter();
    let shown = 0;
    const file = await download(address, (share) => {
      // Not a message for each of the thousands of parts.
      if (started || (share < 1 && share - shown < 0.01)) return;
      shown = share;
      post({ type: "loading", share });
    });
    return openGraphics(readNetwork(new Checkpoint(file)), queue ? MOST : 1);
  })();
  const mine = graphics;
  // For example after the computer slept. The next question loads the network again, from the browser's storage.
  const forget = () => {
    if (graphics === mine) graphics = null;
  };
  void mine.then(({ lost }) => lost).catch(forget);
  return mine;
}

async function answer(questions: Analyse[]): Promise<void> {
  const games = questions.map(({ start, moves }) => {
    const game = Game.parse(start, moves);
    if (!game) throw new Error("this position is not legal");
    return game;
  });
  const loaded = await load();
  const current = questions.filter((question) => waiting.includes(question));
  if (!current.length) return;
  started = true;
  for (const { id } of current) post({ type: "started", id, threads: 1, device: loaded.name });
  const open = games.flatMap((game, i) => (game.moves.length ? [{ i, planes: game.planes(), elo: questions[i]?.elo ?? DEFAULT_ELO, moves: game.moves.map(({ index }) => index) }] : []));
  const chances: Chance[][] = questions.map(() => []);
  try {
    const begun = performance.now();
    const scores = open.length ? await loaded.evaluate(open) : [];
    const each = (performance.now() - begun) / open.length;
    if (open.length) size = Math.max(1, Math.min(MOST, Math.floor(UNHURRIED / each)));
    for (const [n, { i }] of open.entries()) chances[i] = (games[i] as Game).chances(scores[n] as Float32Array);
  } catch (e) {
    // Gives the memory back. The next question begins anew.
    graphics = null;
    loaded.close();
    throw e;
  }
  for (const [i, question] of questions.entries()) {
    if (!waiting.includes(question)) continue;
    post({ type: "policy", id: question.id, moves: chances[i] as Chance[] });
    post({ type: "done", id: question.id });
  }
}

async function work(): Promise<void> {
  if (busy) return;
  busy = true;
  while (waiting.length) {
    if (queue && waiting.length < size) await new Promise((resolve) => setTimeout(resolve, GATHER));
    const questions = waiting.slice(0, size);
    await answer(questions).catch(fail);
    waiting = waiting.filter((question) => !questions.includes(question));
  }
  busy = false;
}

self.onmessage = ({ data }: MessageEvent<Start | Question>) => {
  if (data.type === "start") {
    address = data.network;
    queue = data.queue === true;
    // The first question follows at once and reports what goes wrong.
    load().catch(() => {});
    return;
  }
  if (data.type === "analyse") waiting = queue ? [...waiting, data] : [data];
  else {
    for (const { id } of waiting) post({ type: "done", id });
    waiting = [];
  }
  void work();
};
