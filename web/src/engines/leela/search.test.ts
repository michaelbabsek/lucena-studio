import { Chess } from "chessops/chess";
import { makeFen, parseFen } from "chessops/fen";
import { describe, expect, it } from "vitest";
import type { Line } from "@/lib/engine";
import { canMate, keyOf, legalMoves, Path, readMove, unpack, writeMove } from "./position";
import { centipawns, Search, type SearchOptions, type Task, timeFor } from "./search";
import { NONE, REPEATED, type Tree } from "./tree";
import type { Evaluated, Evaluator, Input } from "./types";

const at = (fen: string) => Chess.fromSetup(parseFen(fen).unwrap()).unwrap();

/** Counts the pieces, seen from the side to move, and has no opinion on moves. */
class Counter implements Evaluator {
  readonly device = "test";
  readonly maxBatch = 64;
  batches = 0;
  positions = 0;
  constructor(private readonly delay = 0, public broken = false) {}
  async evaluate(batch: Input[]): Promise<Evaluated[]> {
    this.batches++;
    this.positions += batch.length;
    if (this.delay) await new Promise((r) => setTimeout(r, this.delay));
    if (this.broken) throw new Error("device lost");
    return batch.map(({ planes, moves }) => {
      let balance = 0;
      for (const [kind, worth] of [1, 3, 3, 5, 9].entries()) {
        for (let square = 0; square < 64; square++) balance += worth * (planes[kind * 64 + square]! - planes[(6 + kind) * 64 + square]!);
      }
      const v = Math.tanh(balance / 6) * 0.98;
      const draw = (1 - Math.abs(v)) * 0.6;
      return { wdl: [(1 + v - draw) / 2, draw, (1 - v - draw) / 2], policy: new Float32Array(moves.length).fill(1 / moves.length), movesLeft: 60 };
    });
  }
  destroy() {}
}

async function run(task: Partial<Task>, options?: SearchOptions, network = new Counter()) {
  const search = new Search(network, options);
  const infos: Line[][] = [];
  await search.analyse({ moves: [], lines: 1, nodes: 1500, ...task }, (lines) => infos.push(lines));
  return { search, network, infos, last: infos.at(-1) ?? [] };
}
const treeOf = (search: Search) => (search as unknown as { tree: Tree }).tree;

/** Every visit is over, and each node was visited once itself and otherwise through its children. */
function sound(tree: Tree) {
  for (let node = 0; node < tree.size; node++) {
    expect(tree.flying[node]).toBe(0);
    let sum = 0;
    for (let c = tree.child[node]!; c !== NONE; c = tree.sibling[c]!) {
      expect(tree.parent[c]).toBe(node);
      sum += tree.visits[c]!;
    }
    if (!tree.terminal[node]) expect(tree.visits[node]).toBe(tree.visits[node] ? sum + 1 : 0);
    expect(Math.abs(tree.wl[node]!)).toBeLessThanOrEqual(1 + 1e-6);
  }
}

describe("moves", () => {
  // Known numbers of positions after so many half moves.
  it.each([
    ["rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", 3, 8902],
    ["r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", 2, 2039],
    ["8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", 3, 2812],
    ["r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", 3, 9467],
  ])("are complete in %s", (fen, depth, expected) => {
    const count = (pos: Chess, rest: number): number => {
      const moves = legalMoves(pos);
      if (rest === 1) return moves.length;
      let sum = 0;
      for (const move of moves) {
        const next = pos.clone();
        next.play(unpack(move));
        expect(readMove(pos, writeMove(pos, move))).toBe(move);
        sum += count(next, rest - 1);
      }
      return sum;
    };
    expect(count(at(fen), depth)).toBe(expected);
  });

  it("writes castling as the king's own move", () => {
    const pos = at("r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1");
    expect(writeMove(pos, readMove(pos, "e8g8"))).toBe("e8g8");
    expect(writeMove(pos, readMove(pos, "e8a8"))).toBe("e8c8");
    expect(() => readMove(pos, "e8e6")).toThrow("illegal move");
  });
});

describe("positions", () => {
  it("have the same key however they came about", () => {
    const a = new Path(Chess.default(), ["g1f3", "g8f6", "b1c3"]);
    const b = new Path(Chess.default(), ["b1c3", "g8f6", "g1f3"]);
    expect(keyOf(a.last)).toBe(keyOf(b.last));
    expect(a.cacheKey).toBe(b.cacheKey);
    expect(keyOf(at("r3k3/8/8/8/8/8/8/4K3 w q - 0 1"))).not.toBe(keyOf(at("r3k3/8/8/8/8/8/8/4K3 w - - 0 1")));
    expect(keyOf(at("4k3/8/8/8/8/8/8/4K3 w - - 0 1"))).not.toBe(keyOf(at("4k3/8/8/8/8/8/8/4K3 b - - 0 1")));
  });

  it("count their repetitions, also after going back", () => {
    const path = new Path(Chess.default(), ["g1f3", "g8f6", "f3g1", "f6g8"]);
    expect([path.repeated, path.cycle]).toEqual([1, 4]);
    const there = ["g1f3", "g8f6", "f3g1", "f6g8"].map((uci) => {
      const from = "abcdefgh".indexOf(uci[0]!) + 8 * (Number(uci[1]) - 1);
      return from | (("abcdefgh".indexOf(uci[2]!) + 8 * (Number(uci[3]) - 1)) << 6);
    });
    path.go(there);
    expect(path.repeated).toBe(2);
    path.go(there.slice(0, 1));
    expect(path.repeated).toBe(1);
    path.go([]);
    expect(makeFen(path.last.toSetup())).toContain("4 3");
  });

  it("know when nobody can win", () => {
    expect(canMate(at("4k3/8/8/8/8/8/8/4KN2 w - - 0 1"))).toBe(false);
    expect(canMate(at("4k1b1/8/8/8/8/8/8/4KB2 w - - 0 1"))).toBe(false);
    expect(canMate(at("4kb2/8/8/8/8/8/8/4KB2 w - - 0 1"))).toBe(true);
    expect(canMate(at("4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"))).toBe(true);
  });
});

// Thousands of positions take their time on a busy computer.
describe("search", { timeout: 60_000 }, () => {
  it("counts every visit once, also with several batches on their way", async () => {
    for (const options of [{ batch: 1, parallel: 1 }, { batch: 16, parallel: 1 }, { batch: 32, parallel: 3 }]) {
      const { search, last } = await run({ nodes: 3000 }, options, new Counter(1));
      const tree = treeOf(search);
      sound(tree);
      expect(tree.visits[0]).toBe(last[0]!.nodes);
      expect(last[0]!.nodes).toBeGreaterThanOrEqual(3000);
    }
  });

  it("wins the queen", async () => {
    const { last } = await run({ start: "4k3/8/8/3q4/8/2N5/8/4K2R w - - 0 1" });
    expect(last[0]!.pv[0]).toBe("c3d5");
    expect(last[0]!.cp).toBeGreaterThan(100);
  });

  it("gives scores from White's point of view", async () => {
    const { last } = await run({ start: "4k2r/8/2n5/8/3Q4/8/8/4K3 b - - 0 1" });
    expect(last[0]!.pv[0]).toBe("c6d4");
    expect(last[0]!.cp).toBeLessThan(-100);
  });

  it("finds a mate and stops", async () => {
    const one = await run({ start: "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1", nodes: undefined });
    expect(one.last[0]).toMatchObject({ mate: 1, cp: null, pv: ["a1a8"] });
    const two = await run({ start: "7k/8/8/8/8/8/R7/1R4K1 w - - 0 1", nodes: undefined });
    expect(two.last[0]!.mate).toBe(2);
    expect(two.last[0]!.pv).toHaveLength(3);
    const black = await run({ start: "r5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1", nodes: undefined });
    expect(black.last[0]).toMatchObject({ mate: -1, pv: ["a8a1"] });
    sound(treeOf(two.search));
  });

  it("knows when it gets mated itself, and ends because nothing is left to find", async () => {
    const { last, search } = await run({ start: "8/8/8/8/8/6k1/r7/7K w - - 0 1", nodes: undefined });
    expect(last[0]).toMatchObject({ mate: -1, pv: ["h1g1", "a2a1"] });
    sound(treeOf(search));
  });

  it("says nothing about a game that is over", async () => {
    expect((await run({ moves: ["f2f3", "e7e5", "g2g4", "d8h4"] })).infos).toEqual([]);
    expect((await run({ start: "7k/5Q2/6K1/8/8/8/8/8 b - - 0 1" })).infos).toEqual([]);
  });

  it("counts a repetition within the search as a draw", async () => {
    const { search } = await run({ start: "7k/8/8/p1p1p1p1/P1P1P1P1/8/8/7K w - - 0 1", nodes: 6000 });
    const tree = treeOf(search);
    const repeated = Array.from({ length: tree.size }, (_, node) => node).filter((node) => tree.terminal[node] === REPEATED);
    expect(repeated.length).toBeGreaterThan(0);
    for (const node of repeated) {
      let plies = 0;
      for (let n = node; n !== 0; n = tree.parent[n]!) plies++;
      expect(plies).toBeGreaterThanOrEqual(tree.left[node]!);
      expect([tree.wl[node]! + 0, tree.draw[node]]).toEqual([0, 1]);
    }
  });

  it("sees the end by the fifty-move rule", async () => {
    const { last } = await run({ start: "7k/8/8/8/8/8/R7/K7 w - - 99 100", lines: 3, nodes: 300 });
    expect(last.map((l) => l.cp)).toEqual([0, 0, 0]);
  });

  it("orders several lines by visits", async () => {
    const { search, last } = await run({ lines: 4 });
    expect(last.map((l) => l.rank)).toEqual([1, 2, 3, 4]);
    expect(new Set(last.map((l) => l.pv[0])).size).toBe(4);
    const tree = treeOf(search);
    const visits = last.map((l) => {
      for (let c = tree.child[0]!; c !== NONE; c = tree.sibling[c]!) if (writeMove(Chess.default(), tree.move[tree.edge[c]!]!) === l.pv[0]) return tree.visits[c]!;
      return 0;
    });
    expect(visits).toEqual([...visits].sort((a, b) => b - a));
  });

  it("keeps what it knows when the game goes on", async () => {
    const { search, network, last } = await run({ nodes: 4000 });
    const [move, reply] = last[0]!.pv as [string, string];
    const before = network.positions;
    const infos: Line[][] = [];
    await search.analyse({ moves: [move, reply], lines: 1, nodes: 1 }, (lines) => infos.push(lines));
    expect(network.positions).toBe(before);
    expect(infos.at(-1)![0]!.nodes).toBeGreaterThan(1);
    sound(treeOf(search));
    await search.analyse({ moves: [move, reply], lines: 1, nodes: 2000 }, () => undefined);
    sound(treeOf(search));
    // Going back begins anew, but the network is asked only for what has been forgotten.
    const again = network.positions;
    await search.analyse({ moves: [], lines: 1, nodes: 1000 }, () => undefined);
    expect(network.positions - again).toBeLessThan(300);
  });

  it("takes back repetitions whose first position is now behind the board", async () => {
    const network = new Counter();
    const search = new Search(network);
    const start = "6k1/5p1p/8/8/7Q/1q6/1r5P/7K w - - 0 1";
    const moves: string[] = [];
    for (const move of ["h4d8", "g8g7", "d8g5", "g7f8"]) {
      await search.analyse({ start, moves, lines: 1, nodes: 3000 }, () => undefined);
      const tree = treeOf(search);
      for (let node = 0; node < tree.size; node++) expect(tree.flying[node]).toBe(0);
      moves.push(move);
    }
    await search.analyse({ start, moves, lines: 1, nodes: 3000 }, () => undefined);
    sound(treeOf(search));
  });

  it("stops at a depth, on request and for a new question", async () => {
    const { last } = await run({ nodes: undefined, depth: 3 });
    expect(last[0]!.depth).toBe(3);

    const search = new Search(new Counter(2));
    const first = search.analyse({ moves: [], lines: 1 }, () => undefined);
    const skipped = search.analyse({ moves: ["d2d4"], lines: 1 }, () => expect.unreachable());
    const seen: Line[][] = [];
    const second = search.analyse({ moves: ["e2e4"], lines: 1 }, (lines) => seen.push(lines));
    await first;
    await skipped;
    await new Promise((r) => setTimeout(r, 300));
    search.stop();
    await second;
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.length).toBeLessThan(6);
    expect(readMove(at("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"), seen.at(-1)![0]!.pv[0]!)).toBeGreaterThan(0);
  });

  it("ends when the memory is used up", async () => {
    const { search, last } = await run({ nodes: undefined }, { memory: 240 * 3000 });
    expect(last[0]!.nodes).toBeGreaterThan(500);
    expect(treeOf(search).size).toBeLessThanOrEqual(3000);
    sound(treeOf(search));
  });

  it("recovers after a failure of the network", async () => {
    const network = new Counter(1, true);
    const search = new Search(network);
    await expect(search.analyse({ moves: [], lines: 1, nodes: 100 }, () => undefined)).rejects.toThrow("device lost");
    await expect(search.analyse({ moves: ["e2e5"], lines: 1, nodes: 100 }, () => undefined)).rejects.toThrow("illegal move");
    network.broken = false;
    await search.analyse({ moves: [], lines: 1, nodes: 100 }, () => undefined);
    sound(treeOf(search));
  });
});

describe("scores", () => {
  it("are those of Lc0", () => {
    expect(centipawns(0, 0.6)).toBe(0);
    expect(centipawns(0.2, 0.7)).toBeGreaterThan(30);
    expect(centipawns(-0.2, 0.7)).toBe(-centipawns(0.2, 0.7));
    // As many wins as anything else.
    expect(centipawns(0.49, 0.49)).toBeGreaterThan(90);
    expect(centipawns(0.49, 0.49)).toBeLessThan(110);
    expect(centipawns(0.999, 0.001)).toBeGreaterThan(5000);
  });
});

describe("time", () => {
  it("is shared out so that some is always left", () => {
    expect(timeFor(40_000, 2000)).toBe(3400);
    expect(timeFor(1000, 2000)).toBe(500);
    expect(timeFor(0, 2000)).toBe(1);
  });

  it("ends the search, by the clock of the side to move", async () => {
    const before = performance.now();
    const { last } = await run({ nodes: undefined, lines: 4, moves: ["e2e4"], clock: { white: 1e9, black: 2000, increment: 0 } }, undefined, new Counter(1));
    expect(performance.now() - before).toBeGreaterThanOrEqual(100);
    expect(performance.now() - before).toBeLessThan(1500);
    expect(last).toHaveLength(4);
  });

  it("is not used up when one move is far ahead", async () => {
    // Taking the queen is the only good move.
    const { last } = await run({ nodes: undefined, start: "4k3/8/8/3q4/4P3/8/8/4K3 w - - 0 1", clock: { white: 200_000, black: 1, increment: 0 } }, undefined, new Counter(1));
    expect(last[0]!.pv[0]).toBe("e4d5");
  }, 9000);

  it("is used up when it is fixed, also with one move far ahead", async () => {
    const before = performance.now();
    const { last } = await run({ nodes: undefined, start: "3q4/8/6k1/8/8/8/8/3QK3 w - - 0 1", time: 300 }, undefined, new Counter(1));
    expect(performance.now() - before).toBeGreaterThanOrEqual(299);
    expect(last[0]?.pv[0]).toBe("d1d8");
  });

  it("is kept by a slow device as well, which gets fewer positions at once and always finds a move", async () => {
    class Slow extends Counter {
      largest = 0;
      private queue: Promise<unknown> = Promise.resolve();
      override evaluate(batch: Input[]): Promise<Evaluated[]> {
        this.largest = Math.max(this.largest, batch.length);
        const answer = this.queue.then(() => new Promise((r) => setTimeout(r, batch.length * 60))).then(() => super.evaluate(batch));
        this.queue = answer;
        return answer;
      }
    }
    const network = new Slow();
    const before = performance.now();
    const { last } = await run({ nodes: undefined, time: 1000 }, undefined, network);
    expect(performance.now() - before).toBeLessThan(2500);
    expect(network.largest).toBeLessThanOrEqual(4);
    expect(last).toHaveLength(1);
    expect((await run({ nodes: undefined, time: 1 }, undefined, new Slow())).last).toHaveLength(1);
  });
});
