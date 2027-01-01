import { afterEach, describe, expect, it, vi } from "vitest";
import { OnlineError, accountGames, convertMasters, knownMasters, masters, mastersPause, mastersPgn, validName } from "./online";

const empty = { white: 1, draws: 2, black: 3, moves: [], topGames: [] };
const reply = (value: unknown, status = 200) => new Response(typeof value === "string" ? value : JSON.stringify(value), { status });
afterEach(() => vi.useRealTimers());

describe("masters explorer", () => {
  it("normalises castling and results", () => {
    const out = convertMasters({
      ...empty,
      moves: [{ san: "O-O", uci: "e1h1", white: 1, draws: 0, black: 0, averageRating: 2500 }],
      topGames: [{ id: "x", winner: null, white: { name: "A", rating: 1 }, black: { name: "B", rating: 2 }, year: 2020 }],
    });
    expect(out).toMatchObject({ total: 6, moves: [{ uci: "e1g1", averageElo: 2500 }], games: [{ result: "1/2-1/2", date: "2020" }] });
  });

  it("runs one request at a time, caches, and pauses after a rate limit", async () => {
    let active = 0;
    let most = 0;
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      most = Math.max(most, ++active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return reply(empty);
    });
    const signal = new AbortController().signal;
    await Promise.all([...["a", "b", "c", "a"].map((fen) => masters(fen, signal)), mastersPgn("x")]);
    await masters("a", signal);
    expect([most, fetch.mock.calls.length]).toEqual([1, 4]);
    expect([knownMasters("a")?.total, knownMasters("z")]).toEqual([6, undefined]);
    fetch.mockResolvedValueOnce(reply("", 429));
    await expect(masters("d", signal)).rejects.toMatchObject({ code: "limit" });
    await expect(masters("e", signal)).rejects.toMatchObject({ code: "limit" });
    await expect(mastersPgn("y")).rejects.toMatchObject({ code: "limit" });
    expect(fetch).toHaveBeenCalledTimes(5);
    expect(mastersPause()).toBeGreaterThan(55_000);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61_000 });
    expect((await masters("e", signal)).total).toBe(6);
  });
});

describe("accounts", () => {
  it("rejects names that could change the address", async () => {
    expect(["../x", "a b", "a?b", ""].some(validName)).toBe(false);
    const fetch = vi.spyOn(globalThis, "fetch");
    await expect(accountGames("lichess", "../x", undefined, new AbortController().signal).next()).rejects.toBeInstanceOf(OnlineError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("loads only new Chess.com months and ignores foreign addresses", async () => {
    const months = ["2026/10", "2026/11", "2026/12"].map((m) => `https://api.chess.com/pub/player/me/games/${m}`);
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => reply(String(url).endsWith("archives") ? { archives: [...months, "https://evil.example/x"] } : "pgn"));
    const out = await Array.fromAsync(accountGames("chesscom", "Me", Date.UTC(2026, 10, 5), new AbortController().signal));
    expect(out).toEqual(["pgn", "pgn"]);
    expect(fetch.mock.calls.map(([u]) => String(u)).every((u) => u.startsWith("https://api.chess.com/pub/player/me/games/"))).toBe(true);
  });

  const month = (answer: (url: string) => Response) =>
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
      String(url).endsWith("archives") ? reply({ archives: ["04", "05", "06"].map((m) => `https://api.chess.com/pub/player/me/games/2020/${m}`) }) : answer(String(url)),
    );
  const all = () => Array.fromAsync(accountGames("chesscom", "me", undefined, new AbortController().signal));

  it("takes a Chess.com month as JSON if its PGN is broken, and goes on", async () => {
    month((url) => (url.endsWith("05/pgn") ? reply("", 404) : url.endsWith("05") ? reply({ games: [{ pgn: "a\n" }, { rules: "bughouse" }, { pgn: "b" }] }) : reply(url.slice(-6))));
    expect(await all()).toEqual(["04/pgn", "a\n\nb", "06/pgn"]);
  });

  it("does not blame the name for a month that is missing altogether", async () => {
    month((url) => (url.includes("05") ? reply("", 404) : reply("pgn")));
    await expect(all()).rejects.toMatchObject({ code: "failed" });
  });

  it("waits when Chess.com limits the requests, and gives up in the end", async () => {
    vi.useFakeTimers();
    let refused = 2;
    const fetch = month((url) => (url.includes("05") && refused-- > 0 ? reply("", 429) : reply("pgn")));
    const games = all();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await games).toEqual(["pgn", "pgn", "pgn"]);
    expect(fetch).toHaveBeenCalledTimes(6);
    refused = Infinity;
    const failed = expect(all()).rejects.toMatchObject({ code: "limit" });
    await vi.advanceTimersByTimeAsync(110_000);
    await failed;
  });

  it("stops waiting when the user cancels", async () => {
    const abort = new AbortController();
    month(() => reply("", 429));
    const games = accountGames("chesscom", "me", undefined, abort.signal).next();
    setTimeout(() => abort.abort(), 20);
    await expect(games).rejects.toMatchObject({ name: "AbortError" });
  });

  it("passes a long Lichess download on in pieces of whole games", async () => {
    const pgn = `[Event "x"]\n[Site "y"]\n\n${"1. e4 e5 ".repeat(500)}*\n\n\n`.repeat(100);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(pgn));
    const out = await Array.fromAsync(accountGames("lichess", "me", undefined, new AbortController().signal));
    expect(out.length).toBeGreaterThan(1);
    expect(out.every((p) => p.trimStart().startsWith("[Event ") && p.trimEnd().endsWith("*"))).toBe(true);
    expect(out.join("")).toBe(pgn);
  });
});
