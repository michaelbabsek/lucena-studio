// SPDX-License-Identifier: AGPL-3.0-only
// The Maia 3 network, after `maia3/models.py` of <https://github.com/CSSLab/maia3> (AGPL-3.0).
//
// The 64 squares are the tokens of a small transformer. Its attention gets an extra bias for every pair of squares
// ("GAB"), computed from the position itself. All sizes follow from the tensors in the file. `graphics.ts` does the large
// part of the work, this file the beginning and the end.
import type { Checkpoint } from "./checkpoint";

export const SQUARES = 64;
/** Eight positions with twelve kinds of pieces. */
export const PLANES = 96;
const ELO_LIMIT = 5000;

/** One row of `inputs` numbers per output. */
export interface Matrix {
  outputs: number;
  inputs: number;
  values: Float32Array;
}
export interface Linear {
  matrix: Matrix;
  bias: Float32Array;
}
export interface LayerNorm {
  weight: Float32Array;
  bias: Float32Array;
}
export interface Block {
  projection: Matrix;
  out: Matrix;
  /** Missing in the smallest network, which uses the average of the squares instead. */
  perSquare: Linear | null;
  reduce: Linear;
  normReduced: LayerNorm;
  expand: Linear;
  normExpanded: LayerNorm;
  normAttention: Float32Array;
  widen: Linear;
  narrow: Linear;
  normBlock: Float32Array;
}
/** Start and end, which stay in memory. */
export interface Ends {
  eloLow: Float32Array;
  eloHigh: Float32Array;
  promotion: Matrix;
}
export interface Network extends Ends {
  width: number;
  heads: number;
  embed: Linear;
  pairs: Matrix;
  blocks: Block[];
  norm: LayerNorm;
  from: Matrix;
  to: Matrix;
}

function expect(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`unknown kind of network (${what})`);
}

/** The numbers are views into the file wherever possible. */
export function readNetwork(file: Checkpoint): Network {
  const matrix = (name: string): Matrix => {
    const { shape, values } = file.tensor(name);
    const [outputs, inputs] = shape;
    if (shape.length !== 2 || !outputs || !inputs) throw new Error(`${name} is not a matrix`);
    return { outputs, inputs, values };
  };
  const vector = (name: string, size: number): Float32Array => {
    const { values } = file.tensor(name);
    if (values.length !== size) throw new Error(`${name} has the wrong size`);
    return values;
  };
  const linear = (name: string): Linear => {
    const weight = matrix(`${name}.weight`);
    return { matrix: weight, bias: vector(`${name}.bias`, weight.outputs) };
  };
  const layerNorm = (name: string, size: number): LayerNorm => ({ weight: vector(`${name}.weight`, size), bias: vector(`${name}.bias`, size) });
  const is = (m: Matrix, outputs: number, inputs: number) => m.outputs === outputs && m.inputs === inputs;

  const pairs = matrix("smolgen_shared_weight");
  const embed = linear("token_projection");
  const width = embed.matrix.outputs;
  const elo = (embed.matrix.inputs - PLANES) / 2;
  expect(pairs.outputs === SQUARES * SQUARES && elo > 0 && Number.isInteger(elo), "input");

  const blocks: Block[] = [];
  while (file.has(`transformer.layers.${blocks.length}.linear1.weight`)) {
    const name = (part: string) => `transformer.layers.${blocks.length}.${part}`;
    const reduce = linear(name("self_attn.sm2"));
    const expand = linear(name("self_attn.sm3"));
    const block: Block = {
      projection: matrix(name("self_attn.mha.in_proj_weight")),
      out: matrix(name("self_attn.mha.out_proj.weight")),
      perSquare: file.has(name("self_attn.sm1.weight")) ? linear(name("self_attn.sm1")) : null,
      reduce,
      normReduced: layerNorm(name("self_attn.ln1"), reduce.matrix.outputs),
      expand,
      normExpanded: layerNorm(name("self_attn.ln2"), expand.matrix.outputs),
      normAttention: vector(name("norm1.weight"), width),
      widen: linear(name("linear1")),
      narrow: linear(name("linear2")),
      normBlock: vector(name("norm2.weight"), width),
    };
    const { perSquare, widen, narrow } = block;
    const gathered = perSquare ? SQUARES * perSquare.matrix.outputs : width;
    expect(
      is(block.projection, 3 * width, width) &&
        is(block.out, width, width) &&
        (!perSquare || perSquare.matrix.inputs === width) &&
        reduce.matrix.inputs === gathered &&
        expand.matrix.inputs === reduce.matrix.outputs &&
        widen.matrix.inputs === width &&
        is(narrow.matrix, width, widen.matrix.outputs),
      "block",
    );
    blocks.push(block);
  }
  const heads = (blocks[0]?.expand.matrix.outputs ?? 0) / pairs.inputs;
  expect(heads > 0 && Number.isInteger(heads) && width % heads === 0 && blocks.every((b) => b.expand.matrix.outputs === heads * pairs.inputs), "heads");

  const [from, to, promotion] = [matrix("proj_sq_from.weight"), matrix("proj_sq_to.weight"), matrix("promo_bias_proj.weight")];
  expect(from.inputs === width && is(to, from.outputs, width) && is(promotion, 4, from.outputs), "output");
  return {
    width,
    heads,
    embed,
    pairs,
    blocks,
    norm: layerNorm("transformer.norm", width),
    from,
    to,
    // Copies, because they stay when the file is no longer needed.
    promotion: { ...promotion, values: promotion.values.slice() },
    eloLow: vector("elo_embedding_low.weight", elo).slice(),
    eloHigh: vector("elo_embedding_high.weight", elo).slice(),
  };
}

/** What the first layer gets: for every square its planes, then the strength of the side to move and of its opponent. */
export function networkInput({ eloLow, eloHigh }: Ends, planes: Uint8Array, elo: number): Float32Array<ArrayBuffer> {
  // The published code weighs the "low" vector with the rating, not the other way round.
  const share = Math.min(Math.max(elo, 0), ELO_LIMIT) / ELO_LIMIT;
  const strength = eloLow.map((low, i) => share * low + (1 - share) * (eloHigh[i] as number));
  const size = PLANES + 2 * strength.length;
  const out = new Float32Array(SQUARES * size);
  for (let square = 0; square < SQUARES; square++) {
    out.set(planes.subarray(square * PLANES, (square + 1) * PLANES), square * size);
    out.set(strength, square * size + PLANES);
    out.set(strength, square * size + PLANES + strength.length);
  }
  return out;
}

/** Scores of all moves, from the last layer seen as start and as target of a move: from-to pairs, then promotions with 8 files, 8 target files and 4 pieces. */
export function moveScores({ promotion }: Ends, from: Float32Array, to: Float32Array): Float32Array {
  const size = promotion.inputs;
  const scale = Math.sqrt(size);
  const dot = (a: Float32Array, i: number, b: Float32Array, k: number) => {
    let sum = 0;
    for (let n = 0; n < size; n++) sum += (a[i * size + n] as number) * (b[k * size + n] as number);
    return sum;
  };
  const scores = new Float32Array(SQUARES * SQUARES + 256);
  for (let i = 0; i < SQUARES; i++) for (let k = 0; k < SQUARES; k++) scores[i * SQUARES + k] = dot(from, i, to, k) / scale;
  for (let target = 0; target < 8; target++) {
    for (let piece = 0; piece < 4; piece++) {
      const extra = dot(promotion.values, piece, to, 56 + target) * scale;
      for (let file = 0; file < 8; file++) scores[SQUARES * SQUARES + file * 32 + target * 4 + piece] = (scores[(48 + file) * SQUARES + 56 + target] as number) + extra;
    }
  }
  return scores;
}

export const REACH = 6;
export const STEPS = 64;

/** For the activation (GELU): the share of the normal distribution below `x`, and its slope times the step, from -6 to 6. The table is computed by summing up the bell curve; between two entries a cubic with the known slopes is exact to about 1e-9. */
export function bellTable(): Float32Array {
  const density = (x: number) => Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);
  const [count, step] = [2 * REACH * STEPS + 2, 1 / STEPS];
  const table = new Float32Array(2 * count);
  // Below -6 lies less than 1e-9.
  let share = 0;
  for (let i = 0; i < count; i++) {
    const x = i * step - REACH;
    table.set([share, density(x) * step], 2 * i);
    // Simpson's rule
    share += (step / 6) * (density(x) + 4 * density(x + step / 2) + density(x + step));
  }
  return table;
}

/** Writes the matrix in blocks of four outputs times four inputs, the inputs of one output next to each other. */
export function blocksOfFour({ outputs, inputs, values }: Matrix, out: Float32Array): void {
  let at = 0;
  for (let first = 0; first < outputs; first += 4) {
    for (let input = 0; input < inputs; input += 4) {
      for (let output = first; output < first + 4; output++) {
        const cell = output * inputs + input;
        out[at++] = values[cell] as number;
        out[at++] = values[cell + 1] as number;
        out[at++] = values[cell + 2] as number;
        out[at++] = values[cell + 3] as number;
      }
    }
  }
}
