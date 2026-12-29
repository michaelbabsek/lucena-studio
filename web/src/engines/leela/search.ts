import { Chess } from "chessops/chess";
import { parseFen } from "chessops/fen";
import type { Line } from "@/lib/engine";
import type { Clock } from "../session";
import { canMate, legalMoves, Path, unpack, writeMove } from "./position";
import { ENDED, NONE, OPEN, REPEATED, Tree } from "./tree";
import type { Evaluated, Evaluator, Input } from "./types";

// The search of Lc0 (src/search/classic of version 0.32) for one thread: PUCT over a tree that the network guides. The
// numbers are its defaults. Values are from the view of the player who moved to a node, so a parent can compare its
// children directly.

const CPUCT = 1.745;
const CPUCT_BASE = 38739;
const CPUCT_FACTOR = 3.894;
/** How much worse than its parent an untried move is taken to be. */
const FPU_REDUCTION = 0.33;
const POLICY_TEMPERATURE = 1.359;
/** Quicker wins and slower losses, once a position is decided. */
const LEFT = { slope: 0.0027, cap: 0.0345, threshold: 0.8, scaled: 1.6521, quadratic: -0.6521 };
/** Visits that may come to a position the network still thinks about, growing with the number of visits so far. */
const COLLISIONS = { most: 80_000, from: 28, to: 145_000, power: 1.25 };
/** Visits that need no network, per batch and position in it. */
const WITHOUT_NETWORK = 2.4;

const INFO_EVERY = 120;
/** Longest time without a look at new messages. */
const PATIENCE = 12;
/** So many visits in a row without a new position mean that everything is decided. */
const NOTHING_NEW = 20_000;
/** A batch may take so long, in milliseconds. A slow device gets fewer positions at once, so that a search still ends in time. */
const UNHURRIED = 250;

export interface SearchOptions {
  /** Positions the network gets at once. */
  batch?: number;
  /** Batches on their way at the same time, so that the graphics processor never waits. */
  parallel?: number;
  /** Memory of the tree in bytes. */
  memory?: number;
  /** Evaluations to keep for positions that come up again. */
  cache?: number;
}

export interface Task {
  start?: string;
  moves: readonly string[];
  lines: number;
  depth?: number;
  nodes?: number;
  /** Time of both sides in milliseconds. The search then decides itself when it has seen enough. */
  clock?: Clock;
  /** Milliseconds to use up, unless everything is decided before. */
  time?: number;
}

/** Milliseconds for one move: an even share of what is left and most of the increment, but never all of it. */
export const timeFor = (left: number, increment: number) => Math.max(1, Math.min(left / 20 + increment * 0.7, left / 2));

interface Known {
  wl: number;
  draw: number;
  left: number;
  moves: Uint16Array;
  prior: Float32Array;
}

interface Visit {
  node: number;
  depth: number;
  /** More than one only for collisions, which are taken back later. */
  count: number;
  collision: boolean;
  /** How far a collision could grow without another choice on the way. */
  most: number;
  known?: Known;
  key: number;
  moves?: Uint16Array;
}

interface Batch {
  visits: Visit[];
  answer: Promise<Evaluated[]>;
  size: number;
  sent: number;
}

/** What `pick` needs at one depth of the tree. */
class Level {
  readonly value = new Float64Array(256);
  readonly score = new Float64Array(256);
  readonly started = new Int32Array(256);
  readonly child = new Int32Array(256);
  readonly wanted = new Int32Array(256);
}

export class Search {
  private readonly batch: number;
  private readonly parallel: number;
  private readonly memory: number;
  private readonly cacheSize: number;
  private readonly cache = new Map<number, Known>();
  private readonly levels: Level[] = [];

  private tree: Tree;
  /** What the tree belongs to. */
  private start: string | undefined;
  private moves: readonly string[] | null = null;
  private path!: Path;

  private current = { stopped: false };
  private full = false;
  private running: Promise<void> = Promise.resolve();
  private collisions: Visit[] = [];
  private mostCollisions = 0;
  private limit = 0;
  /** Playouts of this task, and the visits it took over from the one before. */
  private playouts = 0;
  private inherited = 0;
  private depths = 0;
  private idle = 0;
  /** When this task began to calculate, and how long it may. */
  private began = 0;
  private time = 0;
  /** Positions that go to the network together at the moment, at most `batch`. */
  private size: number;
  /** When the last answer of the network came. */
  private heard = 0;

  constructor(
    private readonly network: Evaluator,
    { batch = 32, parallel = 2, memory = 512 * 2 ** 20, cache = 200_000 }: SearchOptions = {},
  ) {
    this.batch = this.size = Math.min(batch, network.maxBatch);
    this.parallel = parallel;
    this.memory = memory;
    this.cacheSize = cache;
    this.tree = new Tree(memory);
  }

  /** Ends the running search soon. Its promise resolves when it has. */
  stop(): void {
    this.current.stopped = true;
  }

  /**
   * Searches until a limit is reached, everything is decided, the memory is full or `stop` is called. Ends the search
   * before it. Rejects if the position is not legal or the network fails.
   */
  analyse(task: Task, onInfo: (lines: Line[]) => void): Promise<void> {
    this.stop();
    const mine = { stopped: false };
    this.current = mine;
    const next = this.running.then(() => (mine.stopped ? undefined : this.run(task, onInfo, mine)));
    this.running = next.catch(() => undefined);
    return next;
  }

  private async run(task: Task, onInfo: (lines: Line[]) => void, mine: { stopped: boolean }): Promise<void> {
    this.full = false;
    this.settle(task);
    this.playouts = this.depths = this.idle = 0;
    this.inherited = this.tree.visits[0]!;
    this.collisions = [];
    const flying: Batch[] = [];
    let told = 0;
    let depth = 1;
    this.began = 0;
    this.path.go([]);
    this.time = task.time ?? (task.clock ? timeFor(task.clock[this.path.last.turn], task.clock.increment) : 0);
    let looked = performance.now();

    const tell = () => {
      told = performance.now();
      // The average depth can go down again; the window would then wait for it to come back.
      depth = Math.max(depth, this.depth);
      const lines = this.report(task.lines, depth, this.began ? (this.playouts * 1000) / Math.max(1, told - this.began) : 0);
      if (lines.length) onInfo(lines);
    };
    const over = () => mine.stopped || this.full || this.finished(task);

    try {
      for (;;) {
        while (flying.length < this.parallel && !over()) {
          this.began ||= performance.now();
          const { visits, inputs, instant } = this.gather();
          for (const visit of visits) if (visit.collision) this.collisions.push(visit);
          if (inputs.length) {
            const answer = this.network.evaluate(inputs, POLICY_TEMPERATURE);
            // It is awaited later; until then a failure must not count as one nobody handles.
            answer.catch(() => undefined);
            flying.push({ visits: visits.filter((v) => !v.collision), answer, size: inputs.length, sent: performance.now() });
          } else if (instant) this.release();
          else break;
          if (performance.now() - looked > PATIENCE) {
            await breathe();
            looked = performance.now();
          }
          if (looked - told > INFO_EVERY && this.playouts) tell();
        }
        const batch = flying.shift();
        if (!batch) {
          if (over()) break;
          // Only collisions were left, and nothing is on its way that could resolve them.
          this.release();
          if (this.idle++ > NOTHING_NEW) break;
          continue;
        }
        this.take(batch, await batch.answer);
        looked = performance.now();
        // It began when the one before was done.
        const each = (looked - Math.max(batch.sent, this.heard)) / batch.size;
        this.heard = looked;
        this.size = Math.max(1, Math.min(this.batch, Math.floor(UNHURRIED / each)));
        if (looked - told > INFO_EVERY) tell();
      }
    } catch (e) {
      // Visits are still open in the tree, so it is of no use any more.
      this.moves = null;
      await Promise.allSettled(flying.map((b) => b.answer));
      throw e;
    }
    this.release();
    tell();
  }

  /** Makes the tree fit the position, and keeps what is known about it. */
  private settle({ start, moves }: Task): void {
    const setup = start ? parseFen(start).unwrap() : null;
    const path = new Path(setup ? Chess.fromSetup(setup).unwrap() : Chess.default(), moves);
    const before = this.start === start ? this.moves : null;
    let root: number = NONE;
    if (before && before.length <= moves.length && before.every((move, i) => move === moves[i])) {
      root = 0;
      for (let i = before.length; i < moves.length && root !== NONE; i++) root = this.tree.find(root, path.moveAt(i));
    }
    const kept = root > 0 ? this.tree.branch(root) : root === 0 ? this.tree : null;
    this.tree = kept ?? new Tree(this.memory);
    if (kept) {
      if (kept.terminal[0] !== OPEN) kept.reopen(0);
    } else {
      this.tree.reserve(1, 0);
      this.tree.add(NONE, NONE);
    }
    this.path = path;
    this.start = start;
    this.moves = [...moves];
  }

  get nodes(): number {
    return this.playouts + this.inherited;
  }
  /** Average depth of the visits, which is what Lc0 calls depth. */
  private get depth(): number {
    return this.playouts ? Math.floor(this.depths / this.playouts) : 0;
  }

  private finished(task: Task): boolean {
    const { lines, depth, nodes } = task;
    const { tree } = this;
    if (!tree.visits[0]) return false;
    if (tree.terminal[0] !== OPEN || this.idle > NOTHING_NEW) return true;
    // Without any move there would be no answer.
    if (tree.child[0] === NONE) return false;
    if (nodes && this.nodes >= nodes) return true;
    if (depth && this.depth >= depth) return true;
    if (this.time && this.enough(task)) return true;
    if (lines > 1) return false;
    for (let c = tree.child[0]!; c !== NONE; c = tree.sibling[c]!) {
      if (tree.terminal[c] === ENDED && tree.wl[c]! > 0 && tree.visits[c]) return true;
    }
    return false;
  }

  /** Whether the time for this move is up, or no other move can catch up with the best one in what is left of it. */
  private enough({ lines, time }: Task): boolean {
    if (!this.began) return false;
    const used = performance.now() - this.began;
    if (used >= this.time) return true;
    if (time || lines > 1 || used < this.time / 10) return false;
    const { tree } = this;
    let [first, second] = [0, 0];
    for (let c = tree.child[0]!; c !== NONE; c = tree.sibling[c]!) {
      const visits = tree.visits[c]!;
      if (visits > first) [first, second] = [visits, first];
      else if (visits > second) second = visits;
    }
    return first - second > (this.playouts / used) * (this.time - used);
  }

  // Choosing positions

  /** Collects positions for the network. Visits that need none are done at once. */
  private gather(): { visits: Visit[]; inputs: Input[]; instant: number } {
    const visits: Visit[] = [];
    const inputs: Input[] = [];
    const mostInstant = Math.floor(WITHOUT_NETWORK * this.size);
    let instant = 0;
    let collisions = collisionsAllowed(this.nodes);
    while (inputs.length < this.size && instant < mostInstant) {
      const count = Math.min(collisions, this.size - inputs.length, mostInstant - instant);
      // Every visit can add a node, and every node needs a place for its moves when the answer is there.
      if (!this.tree.reserve(count + 1, (count + 1 + this.batch * this.parallel) * 218)) {
        this.full = true;
        break;
      }
      const picked: Visit[] = [];
      this.limit = count;
      this.mostCollisions = Number.MAX_SAFE_INTEGER;
      this.pick(0, 1, count, picked);
      let done = 0;
      for (const visit of picked) {
        if (visit.collision) continue;
        const input = this.open(visit);
        if (input) {
          inputs.push(input);
          visits.push(visit);
          this.idle = 0;
        } else {
          this.backup(visit);
          done++;
          this.idle++;
        }
      }
      instant += done;
      for (const visit of picked) {
        if (!visit.collision) continue;
        // Something has changed, so the way may be free now.
        if (done) {
          this.cancel(visit);
          continue;
        }
        const extra = Math.min(visit.most, collisions) - visit.count;
        if (extra > 0) {
          visit.count += extra;
          for (let n = this.tree.parent[visit.node]!; n !== NONE; n = this.tree.parent[n]!) this.tree.flying[n]! += extra;
        }
        visits.push(visit);
        collisions -= visit.count;
      }
      if (collisions <= 0) break;
    }
    return { visits, inputs, instant };
  }

  /** Spreads `limit` visits over what lies below a node, as if they came one after another. */
  private pick(node: number, depth: number, limit: number, out: Visit[]): void {
    const { tree } = this;
    const visits = tree.visits[node]!;
    if (visits === 0 || tree.terminal[node] !== OPEN) {
      if (node === 0 && this.begin(node)) {
        out.push({ node, depth, count: 1, collision: false, most: 0, key: 0 });
        limit--;
      }
      if (limit > 0) {
        const most = limit === this.limit && this.mostCollisions > limit ? this.mostCollisions : 0;
        out.push({ node, depth, count: limit, collision: true, most, key: 0 });
      }
      return;
    }
    if (node === 0) tree.flying[0]! += limit;

    const { value, score, started, child, wanted } = (this.levels[depth] ??= new Level());
    const { prior, wl } = tree;
    const first = tree.firstEdge[node]!;
    // More moves than that cannot have their turn.
    const count = Math.min(tree.edges[node]!, visits + tree.flying[node]! + limit + 2);
    const weight = (CPUCT + CPUCT_FACTOR * Math.log((visits + CPUCT_BASE) / CPUCT_BASE)) * Math.sqrt(Math.max(visits - 1, 1));
    let tried = 0;
    let triedPrior = 0;
    for (let c = tree.child[node]!; c !== NONE; c = tree.sibling[c]!) {
      child[tried] = c;
      if (tree.visits[c]) triedPrior += prior[first + tried]!;
      tried++;
    }
    const untried = -wl[node]! - FPU_REDUCTION * Math.sqrt(triedPrior);
    const decided = Math.abs(wl[node]!) > LEFT.threshold;
    for (let i = 0; i < count; i++) {
      wanted[i] = 0;
      const c = i < tried ? child[i]! : NONE;
      const n = c === NONE ? 0 : tree.visits[c]!;
      started[i] = c === NONE ? 0 : n + tree.flying[c]!;
      value[i] = n ? wl[c]! + (decided ? this.haste(node, c) : 0) : untried;
      score[i] = (prior[first + i]! * weight) / (1 + started[i]!) + value[i]!;
    }

    while (limit > 0) {
      let best = -1;
      let bestScore = -Infinity;
      let second = -Infinity;
      for (let i = 0, enough = false; i < count; i++) {
        const s = score[i]!;
        if (s > bestScore) {
          second = bestScore;
          bestScore = s;
          best = i;
        } else if (s > second) second = s;
        // Untried moves are in order, so two of them are enough to know the best and the second.
        if (enough) break;
        enough = started[i] === 0;
      }
      let take = limit;
      if (second > -Infinity) {
        let until = Number.MAX_SAFE_INTEGER;
        if (value[best]! < second) {
          const next = (prior[first + best]! * weight) / (second - value[best]!) - started[best]!;
          until = Math.floor(Math.max(1, Math.min(next, 1e9)));
        }
        this.mostCollisions = Math.min(this.mostCollisions, until);
        take = Math.min(limit, until);
      }
      limit -= take;
      wanted[best]! += take;
      if (best >= tried) {
        const c = tree.add(node, first + best);
        child[best] = c;
        if (tried) tree.sibling[child[tried - 1]!] = c;
        else tree.child[node] = c;
        tried++;
      }
      const c = child[best]!;
      this.recheck(c, depth);
      if (!this.begin(c)) continue;
      started[best]!++;
      if (tree.visits[c] && tree.terminal[c] === OPEN) {
        tree.flying[c]! += take - 1;
        started[best]! += take - 1;
      } else {
        wanted[best]!--;
        out.push({ node: c, depth: depth + 1, count: 1, collision: false, most: 0, key: 0 });
      }
      score[best] = (prior[first + best]! * weight) / (1 + started[best]!) + value[best]!;
    }
    for (let i = 0; i < tried && i < count; i++) if (wanted[i]) this.pick(child[i]!, depth + 1, wanted[i]!, out);
  }

  /** Whether a visit may begin here. Not if the network is still busy with the first one. */
  private begin(node: number): boolean {
    if (!this.tree.visits[node] && this.tree.flying[node]) return false;
    this.tree.flying[node]!++;
    return true;
  }

  private haste(parent: number, child: number): number {
    const { left, wl } = this.tree;
    const q = wl[child]!;
    const step = Math.max(-LEFT.cap, Math.min(LEFT.cap, LEFT.slope * (left[child]! - left[parent]!)));
    const sure = Math.max(0, Math.abs(q) - LEFT.threshold) / (1 - LEFT.threshold);
    return (q > 0 ? -step : step) * (LEFT.scaled * sure + LEFT.quadratic * sure * sure);
  }

  /** A repetition within the search is no longer one when the game has moved on past its first position. */
  private recheck(node: number, depth: number): void {
    const { tree } = this;
    if (tree.terminal[node] !== REPEATED || depth >= tree.left[node]!) return;
    const count = tree.visits[node]!;
    const wl = tree.wl[node]!;
    const draw = tree.draw[node]!;
    let left = tree.left[node]!;
    for (let n = node; n !== NONE; n = tree.parent[n]!, left++) {
      const rest = tree.visits[n]! - count;
      tree.visits[n] = Math.max(0, rest);
      if (rest > 0) {
        tree.wl[n]! -= (count * (wl - tree.wl[n]!)) / rest;
        tree.draw[n]! -= (count * (draw - tree.draw[n]!)) / rest;
        tree.left[n]! -= (count * (left - tree.left[n]!)) / rest;
      } else tree.wl[n] = tree.draw[n] = tree.left[n] = 0;
    }
    tree.reopen(node);
    this.inherited -= count;
  }

  // Looking at positions

  /** Looks at a position for the first time. Gives what the network has to know, or nothing if the value is known. */
  private open(visit: Visit): Input | null {
    const { tree, path } = this;
    const { node } = visit;
    if (tree.visits[node] || tree.terminal[node] !== OPEN) return null;
    const way: number[] = [];
    for (let n = node; n !== 0; n = tree.parent[n]!) way.push(tree.move[tree.edge[n]!]!);
    path.go(way.reverse());
    const pos = path.last;

    visit.key = path.cacheKey;
    const known = this.cache.get(visit.key);
    const moves = known?.moves ?? legalMoves(pos);
    if (!moves.length) {
      tree.end(node, pos.isCheck() ? 1 : 0);
      return null;
    }
    if (node !== 0) {
      if (!canMate(pos) || pos.halfmoves >= 100 || path.repeated >= 2) {
        tree.end(node, 0);
        return null;
      }
      const plies = visit.depth - 1;
      if (path.repeated === 1 && plies >= 4 && plies >= path.cycle) {
        tree.end(node, 0, path.cycle, REPEATED);
        return null;
      }
    }
    if (known) {
      visit.known = known;
      tree.expand(node, known.moves, known.prior);
      return null;
    }
    visit.moves = moves;
    return path.input(moves);
  }

  /** Puts the answers of the network into the tree. */
  private take({ visits }: Batch, answers: Evaluated[]): void {
    for (const [i, visit] of visits.entries()) {
      const { wdl, policy, movesLeft } = answers[i]!;
      const moves = visit.moves!;
      const order = Array.from(moves, (_, m) => m).sort((a, b) => policy[b]! - policy[a]!);
      const known: Known = {
        wl: wdl[2] - wdl[0],
        draw: wdl[1],
        left: movesLeft ?? 0,
        moves: Uint16Array.from(order, (m) => moves[m]!),
        prior: Float32Array.from(order, (m) => policy[m]!),
      };
      if (this.cache.size >= this.cacheSize) for (const oldest of this.cache.keys()) if (this.cache.delete(oldest)) break;
      this.cache.set(visit.key, known);
      visit.known = known;
      this.tree.expand(visit.node, known.moves, known.prior);
      this.backup(visit);
    }
    this.release();
  }

  // Passing results on

  private backup({ node, depth, known }: Visit): void {
    const { tree } = this;
    let v = known?.wl ?? tree.wl[node]!;
    let d = known?.draw ?? tree.draw[node]!;
    let m = known?.left ?? tree.left[node]!;
    let settle = tree.terminal[node] !== OPEN && !tree.visits[node];
    // How much the average of the nodes above changes when one of them turns out to be decided.
    let fix = 0;
    let dv = 0;
    let dd = 0;
    let dm = 0;
    for (let n = node; ; ) {
      if (tree.terminal[n] !== OPEN) {
        v = tree.wl[n]!;
        d = tree.draw[n]!;
        m = tree.left[n]!;
      }
      const count = ++tree.visits[n]!;
      tree.wl[n]! += (v - tree.wl[n]!) / count;
      tree.draw[n]! += (d - tree.draw[n]!) / count;
      tree.left[n]! += (m - tree.left[n]!) / count;
      tree.flying[n]!--;
      if (fix && tree.terminal[n] === OPEN) {
        tree.wl[n]! += (fix * dv) / count;
        tree.draw[n]! += (fix * dd) / count;
        tree.left[n]! += (fix * dm) / count;
      }
      const p = tree.parent[n]!;
      if (p === NONE) break;
      if (tree.terminal[p] !== OPEN) fix = 0;
      if (settle) {
        settle = false;
        if (p !== 0 && tree.terminal[p] === OPEN) {
          const wl = tree.wl[p]!;
          const draw = tree.draw[p]!;
          const left = tree.left[p]!;
          settle = this.narrow(p, m);
          if (tree.terminal[p] !== OPEN) {
            fix = tree.visits[p]!;
            dv = wl - tree.wl[p]!;
            dd = tree.draw[p]! - draw;
            dm = tree.left[p]! - left;
          }
        }
      }
      v = -v;
      dv = -dv;
      m++;
      n = p;
    }
    this.playouts++;
    this.depths += depth;
  }

  /** Works out from its children which results a node can still have. False if that is every one. */
  private narrow(node: number, m: number): boolean {
    const { tree } = this;
    let lower = -1;
    let upper = -1;
    let longest = 0;
    let children = 0;
    for (let c = tree.child[node]!; c !== NONE; c = tree.sibling[c]!) {
      children++;
      lower = Math.max(lower, tree.lower[c]!);
      upper = Math.max(upper, tree.upper[c]!);
      if (tree.lower[c] === 1) break;
      if (tree.upper[c] === -1) longest = Math.max(longest, tree.left[c]!);
    }
    if (lower < 1 && children < tree.edges[node]!) upper = 1;
    if (lower === -1 && upper === 1) return false;
    if (lower === upper) tree.end(node, -upper, (upper === -1 ? Math.max(longest, m) : m) + 1);
    else {
      tree.lower[node] = -upper;
      tree.upper[node] = -lower;
    }
    return true;
  }

  private cancel({ node, count }: Visit): void {
    const { flying, parent } = this.tree;
    for (let n = parent[node]!; n !== NONE; n = parent[n]!) flying[n]! -= count;
  }

  /** Takes all collisions back, because there are new results. */
  private release(): void {
    for (const visit of this.collisions) this.cancel(visit);
    this.collisions = [];
  }

  // Telling the result

  /** Up to `count` children, the best first: wins by length, then by visits, losses last. */
  private best(node: number, count: number): number[] {
    const { tree } = this;
    const children: number[] = [];
    for (let c = tree.child[node]!; c !== NONE; c = tree.sibling[c]!) children.push(c);
    const rank = (c: number) => (tree.visits[c] && tree.terminal[c] !== OPEN ? Math.sign(tree.wl[c]!) : 0);
    children.sort((a, b) => {
      const kind = rank(a);
      if (kind !== rank(b)) return rank(b) - kind;
      if (kind) return kind * (tree.left[a]! - tree.left[b]!);
      if (tree.visits[a] && tree.visits[b] && tree.terminal[a] !== OPEN && tree.terminal[b] !== OPEN) return tree.left[a]! - tree.left[b]!;
      return tree.visits[b]! - tree.visits[a]! || tree.wl[b]! - tree.wl[a]! || tree.edge[a]! - tree.edge[b]!;
    });
    return children.slice(0, count);
  }

  private report(count: number, depth: number, nps: number): Line[] {
    const { tree } = this;
    this.path.go([]);
    const root = this.path.last;
    const side = root.turn === "white" ? 1 : -1;
    const common = { depth, nps: Math.round(nps), nodes: this.nodes };
    const lines = this.best(0, count).map((child, i): Line => {
      const visited = tree.visits[child]! > 0;
      const wl = visited ? tree.wl[child]! : -tree.wl[0]!;
      const draw = visited ? tree.draw[child]! : tree.draw[0]!;
      const mate = visited && tree.terminal[child] !== OPEN && wl !== 0;
      const pos = root.clone();
      const pv: string[] = [];
      for (let depth = 0, next: number | undefined = child; next !== undefined; next = this.best(next, 1)[0], depth++) {
        const move = tree.move[tree.edge[next]!]!;
        pv.push(writeMove(pos, move));
        pos.play(unpack(move));
        if (!tree.visits[next]) break;
      }
      return {
        rank: i + 1,
        ...common,
        cp: mate ? null : side * centipawns(wl, draw) || 0,
        mate: mate ? side * Math.sign(wl) * Math.floor(Math.round(tree.left[child]!) / 2 + 1) : null,
        pv,
      };
    });
    return lines;
  }
}

/** Lc0's score for an expected result (its `WDL_mu`): 100 is where a win becomes as likely as not. */
export function centipawns(wl: number, draw: number): number {
  const win = (1 + wl - draw) / 2;
  const loss = (1 - wl - draw) / 2;
  const simple = 45 * Math.tan(1.56728071628 * wl);
  const certain = (p: number) => p <= 0.0001 || p >= 0.9999;
  if (certain(win) || certain(draw) || certain(loss) || Math.abs(wl) + draw >= 0.996) return Math.trunc(simple);
  const a = Math.log(1 / loss - 1);
  const b = Math.log(1 / win - 1);
  const mu = (a - b) / (a + b);
  return Math.trunc(mu !== 0 && (Math.abs(mu) < 1 || Math.abs(simple) < Math.abs(100 * mu)) ? 100 * mu : simple);
}

function collisionsAllowed(nodes: number): number {
  const { most, from, to, power } = COLLISIONS;
  if (nodes >= to) return most;
  if (nodes <= from) return 1;
  return Math.round(1 + (most - 1) * ((nodes - from) / (to - from)) ** power);
}

const channel = new MessageChannel();
let resume: (() => void) | null = null;
channel.port1.onmessage = () => resume?.();
/** Lets messages in that have arrived meanwhile. */
function breathe(): Promise<void> {
  return new Promise((resolve) => {
    resume = resolve;
    channel.port2.postMessage(null);
  });
}
