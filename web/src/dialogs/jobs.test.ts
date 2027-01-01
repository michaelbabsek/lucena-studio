import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type JobState, api } from "@/lib/api";
import { openDialog, state } from "@/lib/state";
import { accounts, daysOf, fetchGames } from "./import-accounts";
import { errorTable } from "./import-progress";
import type { Source } from "./import-source";
import { nested, taken } from "./import-target";
import { batchOf, details, skipWaiting, startImports, totals } from "./jobs";

vi.mock("./import-source", async (original) => ({ ...(await original<object>()), contentOf: async (s: Source) => new Blob([s.name]) }));

const result = (change: Partial<JobState> = {}): JobState => ({ imported: 2, duplicates: 1, failed: 0, errors: [], done: true, message: null, progress: 1, ...change });
const source = (name: string): Source => ({ key: name, name, size: 1, open: () => new Blob().stream() });
const finished = () => vi.waitFor(() => expect(state.get().jobs.every((j) => j.done)).toBe(true), 5000);

beforeEach(() => {
  state.set({ jobs: [], dialog: null, notice: null, revision: 0 });
  accounts.set({ list: null, running: {}, outcome: {} });
});

describe("file imports", () => {
  it("runs one file after the other, survives lost polls, and goes on after a failure", async () => {
    const order: string[] = [];
    let next = 0;
    vi.spyOn(api, "startImport").mockImplementation(async (_c, _k, data) => {
      const name = await new Response(data).text().catch(() => "");
      order.push(`start ${++next}`);
      if (next === 2) throw new ApiError(`bad ${name}`);
      return { job: next };
    });
    let polls = 0;
    vi.spyOn(api, "job").mockImplementation(async (id) => {
      if (++polls === 1) throw new TypeError("network");
      order.push(`end ${id}`);
      return result();
    });
    const id = startImports(4, false, [source("a"), source("b"), source("c")]);
    expect(state.get().jobs.map((j) => j.name)).toEqual(["a", "b", "c"]);
    await finished();
    expect(order).toEqual(["start 1", "end 1", "start 2", "start 3", "end 3"]);
    const batch = batchOf(id, state.get().jobs, details.get().of);
    expect(totals(batch)).toEqual({ imported: 4, duplicates: 2, failed: 0 });
    expect(batch.map((j) => !!j.message)).toEqual([false, true, false]);
    expect(state.get().revision).toBe(3);
    expect(state.get().notice?.error).toBe(true);
  });

  it("drops waiting files on request and stays quiet while its dialog is open", async () => {
    const start = vi.spyOn(api, "startImport").mockResolvedValue({ job: 1 });
    vi.spyOn(api, "job").mockResolvedValue(result());
    const id = startImports(4, false, [source("a"), source("b")]);
    openDialog({ type: "job", id });
    await vi.waitFor(() => expect(details.get().of[id]?.phase).toBe("running"));
    skipWaiting(id);
    await finished();
    await new Promise((r) => setTimeout(r, 20));
    expect(start).toHaveBeenCalledTimes(1);
    expect(state.get().notice).toBeNull();
  });
});

describe("accounts", () => {
  const month = (m: string) => `https://api.chess.com/pub/player/anna/games/${m}`;
  const pgn = (day: string) => `[Event "x"]\n[UTCDate "${day}"]\n\n1. e4 *\n`;
  const server = (saved: unknown = null) => {
    vi.spyOn(api, "setting").mockResolvedValue(saved);
    vi.spyOn(api, "job").mockResolvedValue(result());
    vi.spyOn(api, "startImport").mockResolvedValue({ job: 1 });
    vi.spyOn(api, "collections").mockResolvedValue([{ sample: false, id: 7, name: "Chess.com: Anna", parent: null, games: 1 }]);
    return { create: vi.spyOn(api, "createCollection").mockResolvedValue({ id: 9 }), save: vi.spyOn(api, "saveSetting").mockResolvedValue(new Response()) };
  };
  const idle = () => vi.waitFor(() => expect(accounts.get().running).toEqual({}), 5000);

  it("remembers how far an interrupted download came", async () => {
    const { save } = server();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).endsWith("/archives")) return Response.json({ archives: [month("2020/01"), month("2020/02")] });
      return String(url).includes("2020/01") ? new Response(pgn("2020.01.20")) : new Response("", { status: 500 });
    });
    fetchGames("chesscom", "Anna");
    await idle();
    expect(save.mock.calls.at(-1)?.[1]).toEqual([{ service: "chesscom", name: "Anna", collection: 7, since: Date.UTC(2020, 0, 20) }]);
    expect(accounts.get().outcome["chesscom:anna"]?.error).toBe(true);
  });

  it("creates nothing for an unknown name", async () => {
    const { create, save } = server();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("", { status: 404 }));
    fetchGames("lichess", "nobody");
    await idle();
    expect(create).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(state.get().jobs).toEqual([]);
    expect(accounts.get().outcome["lichess:nobody"]).toMatchObject({ error: true });
  });

  it("asks only for new games, and for all of them once the database is gone", async () => {
    const since = Date.UTC(2026, 5, 30);
    const { create } = server([{ service: "lichess", name: "Anna", collection: 7, since }]);
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(pgn("2026.07.01")));
    fetchGames("lichess", "Anna");
    await idle();
    expect(new URL(String(fetch.mock.calls[0]?.[0])).searchParams.get("since")).toBe(String(since - 30 * 86_400_000));
    vi.mocked(api.collections).mockResolvedValue([]);
    fetchGames("lichess", "Anna");
    await idle();
    expect(new URL(String(fetch.mock.calls[1]?.[0])).searchParams.has("since")).toBe(false);
    expect(create).toHaveBeenCalledWith("Lichess: Anna", undefined, "mine");
    expect(accounts.get().list).toMatchObject([{ collection: 9 }]);
  });

  it("finds the first and last day", () => {
    expect(daysOf(pgn("2020.02.03") + pgn("2019.12.31"))).toEqual(["2019-12-31", "2020-02-03"]);
    expect(daysOf('[Date "????.??.??"]')).toBeNull();
  });
});

describe("helpers", () => {
  it("nests databases and compares names without case", () => {
    const list = [{ sample: false, id: 1, name: "A", parent: null, games: 0 }, { sample: false, id: 2, name: "B", parent: null, games: 0 }, { sample: false, id: 3, name: "A1", parent: 1, games: 0 }];
    expect(nested(list).map((c) => [c.id, c.depth])).toEqual([[1, 0], [3, 1], [2, 0]]);
    expect([taken(list, " a "), taken(list, "a", 1), taken(list, "C")]).toEqual([true, false, false]);
  });
  it("quotes the error table and disarms formulas", () => {
    expect(errorTable([["=1+1", 'say "hi"', 3]])).toBe('\ufeff"\'=1+1","say ""hi""","3"\r\n');
  });
});
