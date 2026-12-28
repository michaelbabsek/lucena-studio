// SPDX-License-Identifier: AGPL-3.0-only
// Runs a Maia 3 network in the browser: how likely people of a chosen strength play each move.
import type { Chance } from "@/lib/engine";
import { DEFAULT_ELO } from "@/lib/strength";
import type { Analyse, Answer, Question, Start } from "../session";
import { Checkpoint } from "./checkpoint";
import { download } from "./download";
import { type Graphics, openGraphics } from "./graphics";
import { readNetwork } from "./network";
import { Game } from "./position";

let address = "";
let graphics: Promise<Graphics> | null = null;
/** The last question, until it is answered or stopped. */
let wanted: Analyse | null = null;
let busy = false;
let started = false;

const post = (answer: Answer) => self.postMessage(answer);
const fail = (e: unknown) => post({ type: "error", message: e instanceof Error ? e.message : String(e) });

function load(): Promise<Graphics> {
  graphics ??= (async () => {
    let shown = 0;
    const file = await download(address, (share) => {
      // Not a message for each of the thousands of parts.
      if (started || (share < 1 && share - shown < 0.01)) return;
      shown = share;
      post({ type: "loading", share });
    });
    return openGraphics(readNetwork(new Checkpoint(file)));
  })();
  const mine = graphics;
  // For example after the computer slept. The next question loads the network again, from the browser's storage.
  const forget = () => {
    if (graphics === mine) graphics = null;
  };
  void mine.then(({ lost }) => lost).catch(forget);
  return mine;
}

async function answer(question: Analyse): Promise<void> {
  const { id, start, moves, elo = DEFAULT_ELO } = question;
  const game = Game.parse(start, moves);
  if (!game) throw new Error("this position is not legal");
  const loaded = await load();
  if (wanted !== question) return;
  started = true;
  post({ type: "started", id, threads: 1, device: loaded.name });
  let chances: Chance[] = [];
  try {
    if (game.moves().length) chances = game.chances(await loaded.evaluate(game.planes(), elo));
  } catch (e) {
    // Gives the memory back. The next question begins anew.
    graphics = null;
    loaded.close();
    throw e;
  }
  if (wanted !== question) return;
  post({ type: "policy", id, moves: chances });
  post({ type: "done", id });
}

async function work(): Promise<void> {
  if (busy) return;
  busy = true;
  while (wanted) {
    const question: Analyse = wanted;
    await answer(question).catch(fail);
    if (wanted === question) wanted = null;
  }
  busy = false;
}

self.onmessage = ({ data }: MessageEvent<Start | Question>) => {
  if (data.type === "start") {
    address = data.network;
    // The first question follows at once and reports what goes wrong.
    load().catch(() => {});
    return;
  }
  wanted = data.type === "analyse" ? data : null;
  void work();
};
