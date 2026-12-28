// The search tree. A tree of objects would keep the garbage collector busy, so every property has an array of its own.
// As in Lc0 a position first has only its moves ("edges"); a move gets a node when it is tried for the first time.

export const NONE = -1;
/** Why a node is not searched any further. */
export const OPEN = 0;
export const ENDED = 1;
/** Drawn only because the position was there before in this search. */
export const REPEATED = 2;

/** Bytes for one position with its usual thirty-odd moves, to translate memory into positions. */
const BYTES = 240;
const EDGES_PER_NODE = 32;

export class Tree {
  size = 0;
  edgeCount = 0;
  private capacity = 0;
  private edgeCapacity = 0;
  private readonly maxNodes: number;

  /** Average result from the view of the player who moved here: 1 is a win. */
  wl = new Float64Array(0);
  /** Average chance of a draw. */
  draw = new Float32Array(0);
  /** Average number of half moves left. */
  left = new Float32Array(0);
  visits = new Uint32Array(0);
  /** Visits that have begun and wait for the network. */
  flying = new Int32Array(0);
  parent = new Int32Array(0);
  /** The first child; the others follow with `sibling`, in the order of the edges. */
  child = new Int32Array(0);
  sibling = new Int32Array(0);
  /** The move that leads here. */
  edge = new Int32Array(0);
  firstEdge = new Uint32Array(0);
  edges = new Uint8Array(0);
  terminal = new Uint8Array(0);
  /** Worst and best result that is still possible, -1 to 1. */
  lower = new Int8Array(0);
  upper = new Int8Array(0);

  /** From, to and promotion, see `position.ts`. The most likely move of a position comes first. */
  move = new Uint16Array(0);
  prior = new Float32Array(0);

  constructor(readonly bytes: number) {
    this.maxNodes = Math.max(64, Math.floor(bytes / BYTES));
  }

  /** Makes room for that many more. False if the memory is used up; the tree then stays as it is. */
  reserve(nodes: number, edges: number): boolean {
    const wanted = this.size + nodes;
    const wantedEdges = this.edgeCount + edges;
    const maxEdges = this.maxNodes * EDGES_PER_NODE;
    if (wanted > this.maxNodes || wantedEdges > maxEdges) return false;
    try {
      if (wanted > this.capacity) this.growNodes(Math.min(this.maxNodes, Math.max(wanted, 4096, this.capacity * 1.6) | 0));
      if (wantedEdges > this.edgeCapacity) {
        const capacity = Math.min(maxEdges, Math.max(wantedEdges, 65536, Math.floor(this.edgeCapacity * 1.6)));
        this.move = grown(this.move, new Uint16Array(capacity));
        this.prior = grown(this.prior, new Float32Array(capacity));
        this.edgeCapacity = capacity;
      }
      return true;
    } catch (e) {
      if (e instanceof RangeError) return false;
      throw e;
    }
  }

  private growNodes(capacity: number) {
    this.wl = grown(this.wl, new Float64Array(capacity));
    this.draw = grown(this.draw, new Float32Array(capacity));
    this.left = grown(this.left, new Float32Array(capacity));
    this.visits = grown(this.visits, new Uint32Array(capacity));
    this.flying = grown(this.flying, new Int32Array(capacity));
    this.parent = grown(this.parent, new Int32Array(capacity));
    this.child = grown(this.child, new Int32Array(capacity));
    this.sibling = grown(this.sibling, new Int32Array(capacity));
    this.edge = grown(this.edge, new Int32Array(capacity));
    this.firstEdge = grown(this.firstEdge, new Uint32Array(capacity));
    this.edges = grown(this.edges, new Uint8Array(capacity));
    this.terminal = grown(this.terminal, new Uint8Array(capacity));
    this.lower = grown(this.lower, new Int8Array(capacity));
    this.upper = grown(this.upper, new Int8Array(capacity));
    this.capacity = capacity;
  }

  /** A node nobody has visited. Needs `reserve` first. */
  add(parent: number, edge: number): number {
    const node = this.size++;
    this.wl[node] = 0;
    this.draw[node] = 0;
    this.left[node] = 0;
    this.visits[node] = 0;
    this.flying[node] = 0;
    this.parent[node] = parent;
    this.child[node] = NONE;
    this.sibling[node] = NONE;
    this.edge[node] = edge;
    this.firstEdge[node] = 0;
    this.edges[node] = 0;
    this.terminal[node] = OPEN;
    this.lower[node] = -1;
    this.upper[node] = 1;
    return node;
  }

  /** Gives a node its moves, sorted by `prior`. Needs `reserve` first. */
  expand(node: number, moves: Uint16Array, prior: Float32Array): void {
    this.firstEdge[node] = this.edgeCount;
    this.edges[node] = moves.length;
    this.move.set(moves, this.edgeCount);
    this.prior.set(prior, this.edgeCount);
    this.edgeCount += moves.length;
  }

  /** `result` is 1 if the player who moved here has won. */
  end(node: number, result: number, left = 0, why = ENDED): void {
    if (why !== REPEATED) this.lower[node] = this.upper[node] = result;
    this.terminal[node] = why;
    this.left[node] = left;
    this.wl[node] = result;
    this.draw[node] = result === 0 ? 1 : 0;
    // A move that loses for sure needs no further look.
    if (result < 0 && this.edge[node] !== NONE) this.prior[this.edge[node]!] = 0;
  }

  /** Opens an ended node again. Its value then comes from its children. */
  reopen(node: number): void {
    this.terminal[node] = OPEN;
    this.visits[node] = 0;
    if (!this.edges[node]) return;
    let visits = 1;
    let wl = this.wl[node]!;
    let draw = this.draw[node]!;
    for (let c = this.child[node]!; c !== NONE; c = this.sibling[c]!) {
      const n = this.visits[c]!;
      visits += n;
      wl -= this.wl[c]! * n;
      draw += this.draw[c]! * n;
    }
    this.visits[node] = visits;
    this.wl[node] = wl / visits;
    this.draw[node] = draw / visits;
  }

  /** The child for a move, or `NONE` if it has not been tried. */
  find(node: number, move: number): number {
    for (let c = this.child[node]!; c !== NONE; c = this.sibling[c]!) if (this.move[this.edge[c]!] === move) return c;
    return NONE;
  }

  /** A new tree with nothing but this node and what follows from it. Null if there is no memory for a copy. */
  branch(root: number): Tree | null {
    const to = new Tree(this.bytes);
    if (!to.reserve(1, 0)) return null;
    to.add(NONE, NONE);
    // Until a node of the new tree is handled, its `child` says which node it was in the old one.
    to.child[0] = root;
    for (let node = 0; node < to.size; node++) {
      const old = to.child[node]!;
      const count = this.edges[old]!;
      let children = 0;
      for (let c = this.child[old]!; c !== NONE; c = this.sibling[c]!) children++;
      if (!to.reserve(children, count)) return null;
      to.wl[node] = this.wl[old]!;
      to.draw[node] = this.draw[old]!;
      to.left[node] = this.left[old]!;
      to.visits[node] = this.visits[old]!;
      to.terminal[node] = this.terminal[old]!;
      to.lower[node] = this.lower[old]!;
      to.upper[node] = this.upper[old]!;
      const from = this.firstEdge[old]!;
      const first = to.edgeCount;
      to.expand(node, this.move.subarray(from, from + count), this.prior.subarray(from, from + count));
      let last = NONE;
      for (let c = this.child[old]!; c !== NONE; c = this.sibling[c]!) {
        const copy = to.add(node, first + this.edge[c]! - from);
        to.child[copy] = c;
        if (last !== NONE) to.sibling[last] = copy;
        last = copy;
      }
      to.child[node] = children ? to.size - children : NONE;
    }
    return to;
  }
}

function grown<T extends { set(from: T): void }>(old: T, fresh: T): T {
  fresh.set(old);
  return fresh;
}
