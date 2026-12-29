// Brings the questions of a page to the tab that holds the storage, and the answers back.
import type { Ask, Say } from "./messages";

/** Between the workers of several tabs. */
export type Between =
  /** A new tab asks who holds the storage. */
  | { type: "hello" }
  | { type: "here"; owner: string }
  | { type: "ask"; to: string; from: string; ask: Ask }
  | { type: "say"; to: string | null; say: Say };

export function failure(id: number, status: number, error: string): Say {
  return { type: "response", id, status, kind: "application/json", body: new TextEncoder().encode(JSON.stringify({ error })) };
}

export class Relay {
  private owner: string | null = null;
  private work: ((from: string, ask: Ask) => void) | null = null;
  /** Said by the page before anybody holds the storage. */
  private early: Ask[] = [];
  /** Requests without an answer, and open conversations. */
  private readonly open = new Map<number, Ask>();

  constructor(
    private readonly tab: string,
    private readonly post: (message: Between) => void,
    private readonly page: (say: Say) => void,
  ) {}

  hello(): void {
    this.post({ type: "hello" });
  }

  /** This tab holds the storage from now on. */
  own(work: (from: string, ask: Ask) => void): void {
    this.work = work;
    this.post({ type: "here", owner: this.tab });
    this.follow(this.tab);
  }

  hear(message: Between): void {
    if (message.type === "hello") {
      if (this.work) this.post({ type: "here", owner: this.tab });
    } else if (message.type === "here") this.follow(message.owner);
    else if (message.type === "ask") {
      if (message.to === this.tab) this.work?.(message.from, message.ask);
    } else if (message.to === this.tab || message.to === null) this.tell(message.say);
  }

  /** From the page of this tab. */
  ask(ask: Ask): void {
    if (this.owner === null) this.early.push(ask);
    else this.pass(ask);
  }

  /** To the page of one tab. */
  say(to: string, say: Say): void {
    if (to === this.tab) this.tell(say);
    else this.post({ type: "say", to, say });
  }

  all(say: Say): void {
    this.post({ type: "say", to: null, say });
    this.tell(say);
  }

  private tell(say: Say): void {
    if (say.type === "response" || say.type === "closed") this.open.delete(say.id);
    this.page(say);
  }

  private pass(ask: Ask): void {
    if (ask.type === "request" || ask.type === "connect") this.open.set(ask.id, ask);
    else if (ask.type !== "send") this.open.delete(ask.id);
    if (this.owner === this.tab) this.work?.(this.tab, ask);
    else if (this.owner) this.post({ type: "ask", to: this.owner, from: this.tab, ask });
  }

  private follow(owner: string): void {
    if (this.owner === owner) return;
    this.owner = owner;
    // The tab that did the work is gone. Reading can be repeated; of a change nobody knows whether it was made.
    const lost = [...this.open.values()];
    this.open.clear();
    for (const ask of lost) {
      if (ask.type === "connect") this.page({ type: "closed", id: ask.id });
      else if (ask.type === "request" && ask.method === "GET") this.pass(ask);
      else this.page(failure(ask.id, 503, "the tab that did this was closed, please try again"));
    }
    const early = this.early;
    this.early = [];
    for (const ask of early) this.pass(ask);
  }
}

/** Starts one piece of work after the other, with a pause in which a question can still be taken back. */
export class Queue {
  private readonly waiting = new Map<string, () => void>();
  private readonly bell = new MessageChannel();
  private rung = false;

  constructor() {
    this.bell.port1.onmessage = () => {
      this.rung = false;
      const [first] = this.waiting;
      if (!first) return;
      this.waiting.delete(first[0]);
      this.ring();
      first[1]();
    };
  }

  add(key: string, work: () => void): void {
    this.waiting.set(key, work);
    this.ring();
  }

  drop(key: string): void {
    this.waiting.delete(key);
  }

  private ring(): void {
    if (this.rung || !this.waiting.size) return;
    this.rung = true;
    this.bell.port2.postMessage(null);
  }
}
