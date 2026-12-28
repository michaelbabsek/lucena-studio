// Runs Stockfish as WebAssembly. The program of the npm package `stockfish` is a worker itself and has its network inside.
import script from "stockfish/bin/stockfish-19.js?url&no-inline";
import program from "stockfish/bin/stockfish-19.wasm?url&no-inline";
import type { Answer, Question, Start } from "../session";
import boot from "./boot.js?url&no-inline";
import { Conversation } from "./uci";

const post = (answer: Answer) => self.postMessage(answer);
const absolute = (url: string) => encodeURIComponent(new URL(url, self.location.origin).href);

function start(): Conversation {
  const engine = new Worker(`${boot}#${absolute(program)},${absolute(script)}`);
  const talk = new Conversation((command) => engine.postMessage(command), post, navigator.hardwareConcurrency || 1);
  engine.onmessage = ({ data }: MessageEvent<unknown>) => typeof data === "string" && talk.hear(data);
  engine.onerror = (e) => {
    e.preventDefault();
    talk.fail(e.message || "Stockfish could not be loaded");
  };
  const { port1, port2 } = new MessageChannel();
  let told = -1;
  port1.onmessage = ({ data }: MessageEvent<{ percent: number }>) => {
    const share = Math.floor(Math.min(1, data.percent) * 100) / 100;
    if (share > told) post({ type: "loading", share });
    told = Math.max(told, share);
  };
  engine.postMessage({ progressPort: port2 }, [port2]);
  return talk;
}

let talk: Conversation | undefined;
self.onmessage = ({ data }: MessageEvent<Start | Question>) => {
  if (data.type === "start") talk ??= start();
  else talk?.ask(data);
};
