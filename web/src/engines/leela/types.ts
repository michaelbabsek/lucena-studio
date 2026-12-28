// What the search asks of the network. The network itself is in `network.ts`, the way from a position to it in `encode.ts`
// (`encode(history, repetitions?)`) and `policy.ts` (`policyIndex(pos, move)`, also exported by `encode.ts`).

/** One position for the network. */
export interface Input {
  /** 112 planes with 64 squares each, seen from the side to move. */
  planes: Float32Array;
  /** Places of the legal moves among the 1858 moves of the network. */
  moves: Uint16Array;
}

export interface Evaluated {
  /** Win, draw and loss for the side to move. They add up to 1. */
  wdl: [number, number, number];
  /** For every move of the input, in the same order. They add up to 1. */
  policy: Float32Array;
  /** Half moves until the end of the game, if the network says so. */
  movesLeft?: number;
}

export interface Evaluator {
  /** What calculates, for example "Apple M4". */
  readonly device: string;
  readonly maxBatch: number;
  /** A `temperature` above 1 flattens the policy, as `PolicyTemperature` of Lc0 does. Calls may overlap. */
  evaluate(batch: Input[], temperature?: number): Promise<Evaluated[]>;
  destroy(): void;
}
