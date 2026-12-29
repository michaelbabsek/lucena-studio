import { afterEach, expect, test, vi } from "vitest";
import { type Answer, open } from "./session";

afterEach(() => vi.unstubAllGlobals());

test("a window hears why an engine cannot run, but not after it was closed", async () => {
  const answers: Answer[] = [];
  const listener = { onOpen: () => {}, onAnswer: (answer: Answer) => answers.push(answer) };
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
  open("stockfish", listener);
  open("lc0", listener);
  open("maia3-5m", listener).close();
  await new Promise((resolve) => setTimeout(resolve));
  expect(answers).toEqual([
    { type: "error", message: "this page has no memory that threads can share" },
    { type: "error", message: "the list of engines could not be loaded (404)" },
  ]);
});
