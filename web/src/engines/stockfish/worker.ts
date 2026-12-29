// Stockfish as an engine that `session.ts` can talk to.
import type { Answer, Question, Start } from "../session";
import { startProgram } from "./program";
import { Conversation } from "./uci";

const post = (answer: Answer) => self.postMessage(answer);

function start(): Conversation {
  let told = -1;
  const program = startProgram(
    (text) => talk.hear(text),
    (message) => talk.fail(message),
    (share) => {
      const shown = Math.floor(share * 100) / 100;
      if (shown > told) post({ type: "loading", share: shown });
      told = Math.max(told, shown);
    },
  );
  const talk = new Conversation(program.send, post, navigator.hardwareConcurrency || 1);
  return talk;
}

let talk: Conversation | undefined;
self.onmessage = ({ data }: MessageEvent<Start | Question>) => {
  if (data.type === "start") talk ??= start();
  else talk?.ask(data);
};
