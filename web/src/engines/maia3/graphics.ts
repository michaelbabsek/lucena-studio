// SPDX-License-Identifier: AGPL-3.0-only
// The network on the graphics processor. All buffers and bindings are made once. A run only uploads the input, starts the
// same list of steps and reads the last layer; the small rest is done by `moveScores`. Several positions in one run take
// much less time than one after the other.
import { type Gpu, USAGE, filled, openGpu, readBack, upload } from "../gpu";
import { type Ends, type LayerNorm, type Linear, type Matrix, type Network, REACH, SQUARES, STEPS, bellTable, blocksOfFour, moveScores, networkInput } from "./network";
import source from "./network.wgsl?raw";

const FLOAT = 4;
const KINDS = ["linear", "attend", "join", "normalise", "mean"] as const;
type Kind = (typeof KINDS)[number];
interface Step {
  pipeline: GPUComputePipeline;
  bindings: GPUBindGroup;
  groups: Groups;
}
/** Workgroups for so many positions. */
type Groups = (count: number) => [number, number?, number?];
// Made out here: a function made while the network is copied would keep the whole file in memory.
const across = (first: number, rows: number, each: number): Groups => (count) => [first, Math.ceil((rows * count) / each)];
const line = (rows: number): Groups => (count) => [Math.ceil((rows * count) / 16)];
const layers = (first: number, second: number): Groups => (count) => [first, second, count];

export interface Position {
  planes: Uint8Array;
  elo: number;
  /** The moves to score, see `moveScores`. */
  moves: readonly number[];
}

export interface Graphics {
  /** What calculates. */
  name: string;
  /** Scores of the moves of every position. */
  evaluate: (positions: readonly Position[]) => Promise<Float32Array[]>;
  /** Fails when the graphics processor goes away. */
  lost: Promise<never>;
  close: () => void;
}

const matrices = (n: Network): Matrix[] => [
  n.pairs,
  n.embed.matrix,
  n.from,
  n.to,
  ...n.blocks.flatMap((b) => [b.projection, b.out, b.reduce.matrix, b.expand.matrix, b.widen.matrix, b.narrow.matrix, ...(b.perSquare ? [b.perSquare.matrix] : [])]),
];

/** Copies the network to the graphics processor. Afterwards the file is no longer needed. `most`: positions in one run. */
export async function openGraphics(network: Network, most: number): Promise<Graphics> {
  const all = matrices(network);
  if (all.some((m) => m.inputs % 4 || m.outputs % 4) || (network.width / network.heads) % 4) throw new Error("sizes that the graphics program does not support");
  const gpu = await openGpu(Math.max(most * network.heads * SQUARES * SQUARES * FLOAT, ...all.map((m) => m.values.byteLength)));
  try {
    return await gpu.run(() => build(gpu, network, most));
  } catch (e) {
    gpu.device.destroy();
    throw e;
  }
}

async function build(gpu: Gpu, network: Network, most: number): Promise<Graphics> {
  const { device } = gpu;
  const { width, heads } = network;
  const { STORAGE, UNIFORM, COPY_DST, COPY_SRC, MAP_READ } = USAGE;
  const code = `const WIDTH = ${width / 4}u;\nconst SIDE = ${width / heads / 4}u;\nconst REACH = ${REACH}.0;\nconst STEPS = ${STEPS}.0;\n${source}`;
  const module = device.createShaderModule({ code });
  const made = await Promise.all(KINDS.map((entryPoint) => device.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint } })));
  const pipelines = Object.fromEntries(KINDS.map((kind, i) => [kind, made[i]])) as Record<Kind, GPUComputePipeline>;

  const fixed = (values: Float32Array) => upload(device, values, STORAGE);
  const batch = device.createBuffer({ size: 16, usage: UNIFORM | COPY_DST });
  const bell = fixed(bellTable());
  const steps: Step[] = [];
  const step = (kind: Kind, buffers: [binding: number, buffer: GPUBuffer][], groups: Groups) => {
    const pipeline = pipelines[kind];
    const entries = [[0, batch] as const, ...buffers].map(([binding, buffer]) => ({ binding, resource: { buffer } }));
    steps.push({ pipeline, bindings: device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }), groups });
  };
  /** Room for `rows` rows per position. Four rows are always computed together. All blocks use the same buffers. */
  const rooms = new Map<string, GPUBuffer>();
  const room = (name: string, rows: number, size: number) => {
    const key = `${name} ${rows} ${size}`;
    const found = rooms.get(key) ?? device.createBuffer({ size: Math.ceil((rows * most) / 4) * 4 * size * FLOAT, usage: STORAGE | COPY_SRC | COPY_DST });
    rooms.set(key, found);
    return found;
  };
  const shape = (inputs: number, outputs: number, rows: number, gelu: boolean) => upload(device, new Uint32Array([inputs / 4, outputs / 4, rows, Number(gelu)]), UNIFORM);
  /** `rows` rows of `x` times the matrix. */
  const product = (name: string, x: GPUBuffer, rows: number, matrix: Matrix, bias: Float32Array = new Float32Array(matrix.outputs), gelu = false): GPUBuffer => {
    const weights = filled(device, matrix.values.byteLength, STORAGE, (target) => blocksOfFour(matrix, new Float32Array(target)));
    const out = room(name, rows, matrix.outputs);
    step("linear", [[1, shape(matrix.inputs, matrix.outputs, rows, gelu)], [2, x], [3, weights], [4, fixed(bias)], [5, bell], [6, out]], across(Math.ceil(matrix.outputs / 32), rows, 32));
    return out;
  };
  const linear = (name: string, x: GPUBuffer, rows: number, layer: Linear, gelu = false) => product(name, x, rows, layer.matrix, layer.bias, gelu);
  const normalise = (x: GPUBuffer, rows: number, { weight, bias }: LayerNorm) =>
    step("normalise", [[1, shape(4, weight.length, rows, false)], [2, x], [3, fixed(weight)], [4, fixed(bias)]], line(rows));
  const join = (x: GPUBuffer, change: GPUBuffer, weight: Float32Array) => step("join", [[1, x], [2, change], [3, fixed(weight)]], line(SQUARES));
  const mean = (x: GPUBuffer) => {
    const out = room("gathered", 1, width);
    step("mean", [[1, x], [2, out]], across(Math.ceil(width / 64), 1, 4));
    return out;
  };

  const input = room("input", SQUARES, network.embed.matrix.inputs);
  const x = linear("state", input, SQUARES, network.embed);
  for (const block of network.blocks) {
    const gathered = block.perSquare ? linear("gathered", x, SQUARES, block.perSquare) : mean(x);
    const reduced = linear("reduced", gathered, 1, block.reduce, true);
    normalise(reduced, 1, block.normReduced);
    const expanded = linear("expanded", reduced, 1, block.expand, true);
    normalise(expanded, 1, block.normExpanded);
    const pairs = product("pairs", expanded, heads, network.pairs);
    const projected = product("projected", x, SQUARES, block.projection);
    const joined = room("joined", SQUARES, width);
    step("attend", [[1, projected], [2, pairs], [3, joined]], layers(Math.ceil(heads / 8), SQUARES / 8));
    join(x, product("change", joined, SQUARES, block.out), block.normAttention);
    join(x, linear("change", linear("wide", x, SQUARES, block.widen, true), SQUARES, block.narrow), block.normBlock);
  }
  normalise(x, SQUARES, network.norm);
  const results = [product("from", x, SQUARES, network.from), product("to", x, SQUARES, network.to)] as const;
  const staging = device.createBuffer({ size: results.reduce((sum, b) => sum + b.size, 0), usage: COPY_DST | MAP_READ });

  // Only this stays, so that the file can be freed.
  const inputSize = SQUARES * network.embed.matrix.inputs * FLOAT;
  const ends: Ends = { eloLow: network.eloLow, eloHigh: network.eloHigh, promotion: network.promotion };
  return {
    name: gpu.name,
    lost: gpu.lost,
    close: () => device.destroy(),
    evaluate: (positions) =>
      gpu.run(async () => {
        const count = positions.length;
        device.queue.writeBuffer(batch, 0, new Uint32Array([count, 0, 0, 0]));
        positions.forEach(({ planes, elo }, i) => device.queue.writeBuffer(input, i * inputSize, networkInput(ends, planes, elo)));
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginComputePass();
        for (const { pipeline, bindings, groups } of steps) {
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, bindings);
          pass.dispatchWorkgroups(...groups(count));
        }
        pass.end();
        const wanted = results.map((buffer) => [buffer, (buffer.size / most) * count] as const);
        const [from, to] = (await readBack(device, encoder, wanted, staging)) as [Float32Array, Float32Array];
        const part = (all: Float32Array, i: number) => all.subarray((i * all.length) / count, ((i + 1) * all.length) / count);
        return positions.map(({ moves }, i) => moveScores(ends, part(from, i), part(to, i), moves));
      }),
  };
}
