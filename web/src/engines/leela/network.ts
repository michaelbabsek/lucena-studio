import { gpuName } from "../gpu";
import { moveCodes, POLICY_SIZE, reaches } from "./policy";
import type { Evaluated, Evaluator, Input } from "./types";
import { type Activation, type Dense, download, type Net, type Norm, parseNet } from "./weights";
import source from "./network.wgsl?raw";

export type { Evaluated, Input } from "./types";

const SQUARES = 64;
const PLANES = 112;
const MAX_BATCH = 128;
/** No position has more legal moves than 218. */
const MAX_MOVES = 256;
/** `GPUBufferUsage` and `GPUMapMode`, whose values TypeScript does not know. */
const MAP_READ = 1;
const COPY_SRC = 4;
const COPY_DST = 8;
const UNIFORM = 64;
const STORAGE = 128;
const ACTIVATIONS: Activation[] = ["none", "relu", "relu2", "mish", "swish", "selu"];

/** One step of the calculation. */
interface Step {
  pipeline: GPUComputePipeline;
  group: GPUBindGroup;
  size: Size;
}

/** How many workgroups a step needs: `each` for every position (or move) in the direction `along`, `fixed` in the others. */
interface Size {
  fixed: [x: number, y: number, z: number];
  along: 0 | 1 | 2;
  each: number;
  moves?: boolean;
}

/** A network of Lc0 on the graphics processor. */
export class Network implements Evaluator {
  readonly maxBatch = MAX_BATCH;
  private readonly free: GPUBuffer[] = [];
  private lost: string | null = null;

  private constructor(
    private readonly gpu: GPUDevice,
    readonly device: string,
    private readonly steps: Step[],
    private readonly io: { batch: GPUBuffer; planes: GPUBuffer; wanted: GPUBuffer; results: GPUBuffer },
    private readonly movesLeft: boolean,
  ) {
    void gpu.lost.then(({ message }) => {
      this.lost = message || "the graphics processor is gone";
    });
  }

  /** `half` may forbid 16 bit numbers, which are used wherever the device has them. */
  static async load(url: string, onProgress: (share: number) => void, half = true): Promise<Network> {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("This browser cannot calculate on the graphics processor");
    const net = parseNet(await download(url, onProgress));
    const short = half && adapter.features.has("shader-f16");
    const gpu = await adapter.requestDevice({ requiredFeatures: short ? ["shader-f16"] : [] });
    try {
      const built = await build(gpu, net, short);
      return new Network(gpu, gpuName(adapter.info), built.steps, built.io, !!net.movesLeft);
    } catch (error) {
      gpu.destroy();
      throw error;
    }
  }

  async evaluate(batch: Input[], temperature = 1): Promise<Evaluated[]> {
    if (batch.length <= MAX_BATCH) return this.run(batch, temperature);
    const parts: Promise<Evaluated[]>[] = [];
    for (let i = 0; i < batch.length; i += MAX_BATCH) {
      parts.push(this.run(batch.slice(i, i + MAX_BATCH), temperature));
    }
    return (await Promise.all(parts)).flat();
  }

  destroy(): void {
    this.gpu.destroy();
  }

  private async run(positions: Input[], temperature: number): Promise<Evaluated[]> {
    if (this.lost !== null) throw new Error(this.lost);
    if (!positions.length) return [];
    const { queue } = this.gpu;
    const total = positions.reduce((sum, { moves }) => sum + moves.length, 0);
    const wanted = new Uint32Array(total);
    let at = 0;
    for (const [i, { planes, moves }] of positions.entries()) {
      if (planes.length !== PLANES * SQUARES || moves.length > MAX_MOVES) throw new Error("not a position for Lc0");
      for (const move of moves) {
        if (move >= POLICY_SIZE) throw new Error("not a move of Lc0");
        wanted[at++] = moveCodes[move]! | (i << 14);
      }
    }
    // Everything up to `submit` happens at once, so calls that overlap do not get in each other's way.
    for (const [i, { planes }] of positions.entries()) {
      queue.writeBuffer(this.io.planes, i * PLANES * SQUARES * 4, planes as Float32Array<ArrayBuffer>);
    }
    queue.writeBuffer(this.io.batch, 0, new Uint32Array([positions.length, total]));
    if (total) queue.writeBuffer(this.io.wanted, 0, wanted);
    const size = (positions.length * 4 + total) * 4;
    const copy =
      this.free.pop() ??
      this.gpu.createBuffer({ size: this.io.results.size, usage: MAP_READ | COPY_DST });
    const commands = this.gpu.createCommandEncoder();
    const pass = commands.beginComputePass();
    for (const { pipeline, group, size: { fixed, along, each, moves } } of this.steps) {
      const [x, y, z] = fixed.with(along, Math.ceil((moves ? total : positions.length) * each)) as Size["fixed"];
      if (!x) continue;
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(x, y, z);
    }
    pass.end();
    commands.copyBufferToBuffer(this.io.results, 0, copy, 0, size);
    queue.submit([commands.finish()]);

    try {
      await copy.mapAsync(MAP_READ, 0, size);
    } catch {
      throw new Error(this.lost ?? "the graphics processor did not answer");
    }
    const numbers = new Float32Array(copy.getMappedRange(0, size).slice(0));
    copy.unmap();
    this.free.push(copy);
    let next = positions.length * 4;
    return positions.map(({ moves }, i): Evaluated => {
      const [win, draw, loss] = softmax(numbers.subarray(i * 4, i * 4 + 3), 1);
      const policy = softmax(numbers.subarray(next, next + moves.length), temperature);
      next += moves.length;
      if (!Number.isFinite(win)) throw new Error("the graphics processor gave no usable numbers");
      const result: Evaluated = { wdl: [win!, draw!, loss!], policy };
      if (this.movesLeft) result.movesLeft = numbers[i * 4 + 3]!;
      return result;
    });
  }
}

export function softmax(values: Float32Array, temperature: number): Float32Array {
  let highest = -Infinity;
  for (const value of values) highest = Math.max(highest, value);
  const shares = values.map((value) => Math.exp((value - highest) / temperature));
  let total = 0;
  for (const share of shares) total += share;
  return shares.map((share) => share / total);
}

const word = new Float32Array(1);
const pattern = new Uint32Array(word.buffer);

/** The nearest 16 bit number, as its bits. */
export function toHalf(value: number): number {
  word[0] = value;
  const all = pattern[0]!;
  const sign = (all >>> 16) & 0x8000;
  const size = all & 0x7fffffff;
  if (size >= 0x47800000) return sign | (size > 0x7f800000 ? 0x7e00 : 0x7c00);
  // Below the smallest normal number the steps are 2^-24.
  if (size < 0x38800000) return sign | even(Math.abs(word[0]) * 2 ** 24);
  const rest = size & 0x1fff;
  const cut = (size - 0x38000000) >>> 13;
  return sign | (cut + (rest > 0x1000 || (rest === 0x1000 && cut & 1) ? 1 : 0));
}

function even(value: number): number {
  const low = Math.floor(value);
  const rest = value - low;
  return low + (rest > 0.5 || (rest === 0.5 && low % 2 === 1) ? 1 : 0);
}

const groups = (numbers: number) => Math.ceil(numbers / 4);

/** The weights in the order in which `linear` reads them: for four outputs and four inputs at a time a 4x4 matrix. */
export function arrange({ inputs, outputs, weights }: Dense): Float32Array {
  const wide = groups(inputs);
  const result = new Float32Array(groups(outputs) * wide * 16);
  for (let output = 0; output < outputs; output++) {
    const strip = (output >> 2) * wide * 16 + (output & 3);
    const row = output * inputs;
    for (let input = 0; input < inputs; input++) result[strip + input * 4] = weights[row + input]!;
  }
  return result;
}

async function build(gpu: GPUDevice, net: Net, half: boolean) {
  gpu.pushErrorScope("validation");
  gpu.pushErrorScope("out-of-memory");
  const bytes = half ? 2 : 4;
  const empty = (numbers: number, each = bytes, usage = 0) =>
    gpu.createBuffer({ size: Math.ceil((numbers * each) / 16) * 16, usage: STORAGE | usage });
  const filled = (values: Float32Array) => {
    const buffer = empty(values.length, bytes, COPY_DST);
    gpu.queue.writeBuffer(buffer, 0, half ? Uint16Array.from(values, toHalf) : (values as Float32Array<ArrayBuffer>));
    return buffer;
  };

  const n = half ? "f16" : "f32";
  const module = gpu.createShaderModule({
    code: `${half ? "enable f16;\n" : ""}alias num = ${n};\nalias num4 = vec4<${n}>;\nalias num4x4 = mat4x4<${n}>;\n${source}`,
  });
  const made = new Map<string, Promise<GPUComputePipeline>>();
  const pipeline = (entryPoint: string, constants: Record<string, number>) => {
    const key = entryPoint + JSON.stringify(constants);
    let found = made.get(key);
    if (!found) {
      found = gpu.createComputePipelineAsync({ layout: "auto", compute: { module, entryPoint, constants } });
      made.set(key, found);
    }
    return found;
  };

  const io = {
    batch: gpu.createBuffer({ size: 16, usage: UNIFORM | COPY_DST }),
    planes: empty(MAX_BATCH * PLANES * SQUARES, 4, COPY_DST),
    wanted: empty(MAX_BATCH * MAX_MOVES, 4, COPY_DST),
    results: empty(MAX_BATCH * (4 + MAX_MOVES), 4, COPY_SRC),
  };
  const steps: Promise<Step>[] = [];
  const step = (entry: string, constants: Record<string, number>, buffers: GPUBuffer[], size: Size) => {
    const ready = async (): Promise<Step> => {
      const built = await pipeline(entry, constants);
      const entries = [io.batch, ...buffers].map((buffer, binding) => ({ binding, resource: { buffer } }));
      return { pipeline: built, group: gpu.createBindGroup({ layout: built.getBindGroupLayout(0), entries }), size };
    };
    steps.push(ready());
  };

  /** Room for `numbers` per position. Buffers with the same name are the same one. */
  const rooms = new Map<string, GPUBuffer>();
  const room = (name: string, numbers: number) => {
    let found = rooms.get(name);
    if (!found) rooms.set(name, (found = empty(MAX_BATCH * numbers)));
    return found;
  };

  const linear = (layer: Dense, rows: number, activation: Activation, from: GPUBuffer, to: GPUBuffer, weights = filled(arrange(layer))) => {
    const outputs = groups(layer.outputs);
    const bias = new Float32Array(outputs * 4);
    if (layer.bias) bias.set(layer.bias);
    step(
      "linear",
      { INPUTS: groups(layer.inputs), OUTPUTS: outputs, ROWS: rows, ACTIVATION: ACTIVATIONS.indexOf(activation) },
      [from, weights, filled(bias), to],
      { fixed: [Math.ceil(outputs / 8), 1, 1], along: 1, each: rows / 16 },
    );
  };
  const spread = ({ scale, shift }: Norm) => {
    const both = new Float32Array(scale.length * 2);
    both.set(scale);
    both.set(shift, scale.length);
    return filled(both);
  };
  const normalise = (layer: Norm, state: GPUBuffer) => {
    step("normalise", { OUTPUTS: groups(layer.scale.length), ROWS: 1, EPSILON: 1e-3 }, [state, spread(layer)], {
      fixed: [1, 1, 1],
      along: 0,
      each: 1 / 16,
    });
  };
  const add = (layer: Norm, state: GPUBuffer, change: GPUBuffer) => {
    step(
      "add",
      { OUTPUTS: groups(net.width), ROWS: SQUARES, EPSILON: 1e-6, ALPHA: (2 * net.encoders.length) ** -0.25 },
      [state, spread(layer), change],
      { fixed: [1, 1, 1], along: 0, each: SQUARES / 16 },
    );
  };

  const { width, heads } = net;
  const state = room("state", SQUARES * width);
  const { embedding } = net;
  step(
    "embed",
    { INPUTS: PLANES / 4, OUTPUTS: groups(width), ACTIVATION: ACTIVATIONS.indexOf(net.activation) },
    [io.planes, filled(arrange(planesOnly(embedding))), filled(places(net)), state],
    { fixed: [Math.ceil(width / 32), SQUARES / 8, 1], along: 2, each: 1 },
  );

  const shared = filled(arrange(net.smolgen));
  for (const layer of net.encoders) {
    const { smolgen, q } = layer;
    const narrow = room("narrow", SQUARES * smolgen.compress.outputs);
    const hidden = room("hidden", smolgen.dense1.outputs);
    const makers = room("makers", smolgen.dense2.outputs);
    const pairs = room("pairs", heads * SQUARES * SQUARES);
    linear(smolgen.compress, SQUARES, "none", state, narrow);
    linear(smolgen.dense1, 1, net.smolgenActivation, narrow, hidden);
    normalise(smolgen.norm1, hidden);
    linear(smolgen.dense2, 1, net.smolgenActivation, hidden, makers);
    normalise(smolgen.norm2, makers);
    linear(net.smolgen, heads, "none", makers, pairs, shared);

    const projected = room("projected", SQUARES * q.outputs * 3);
    const joined = room("joined", SQUARES * q.outputs);
    const change = room("change", SQUARES * width);
    linear(stack([layer.q, layer.k, layer.v]), SQUARES, "none", state, projected);
    step("attend", { HEADS: heads, SIDE: q.outputs / heads / 4 }, [projected, pairs, joined], {
      fixed: [Math.ceil(heads / 8), SQUARES / 8, 1],
      along: 2,
      each: 1,
    });
    linear(layer.join, SQUARES, "none", joined, change);
    add(layer.norm1, state, change);
    const inner = room("inner", SQUARES * layer.dense1.outputs);
    linear(layer.dense1, SQUARES, net.ffnActivation, state, inner);
    linear(layer.dense2, SQUARES, "none", inner, change);
    add(layer.norm2, state, change);
  }

  const head = (name: string, layers: { embedding: Dense; dense1: Dense; dense2: Dense }, last: Activation) => {
    const squares = room(`${name} squares`, SQUARES * layers.embedding.outputs);
    const hidden = room(`${name} hidden`, layers.dense1.outputs);
    const result = room(name, 4);
    linear(layers.embedding, SQUARES, net.activation, state, squares);
    linear(layers.dense1, 1, net.activation, squares, hidden);
    linear(layers.dense2, 1, last, hidden, result);
    return result;
  };
  const outcome = head("value", net.value, "none");
  const left = net.movesLeft ? head("moves left", net.movesLeft, "relu") : room("nothing", 4);
  step("collect", {}, [io.results, outcome, left], { fixed: [1, 1, 1], along: 0, each: 1 / 16 });

  const { policy } = net;
  const side = policy.from.outputs;
  const thought = room("policy", SQUARES * policy.embedding.outputs);
  const leaving = room("leaving", SQUARES * side);
  const arriving = room("arriving", SQUARES * side);
  linear(policy.embedding, SQUARES, net.activation, state, thought);
  linear(policy.from, SQUARES, "none", thought, leaving);
  linear(policy.to, SQUARES, "none", thought, arriving);
  // The fourth row counts for every promotion.
  const promoting = policy.promotion.slice(0, side * 3).map((value, i) => value + policy.promotion[side * 3 + (i % side)]!);
  step("moves", { OUTPUTS: groups(side) }, [io.results, io.wanted, leaving, arriving, filled(promoting)], {
    fixed: [1, 1, 1],
    along: 0,
    each: 1 / 64,
    moves: true,
  });

  const all = await Promise.allSettled(steps);
  const problem = (await gpu.popErrorScope()) ?? (await gpu.popErrorScope());
  if (problem) throw new Error(problem.message);
  return {
    io,
    steps: all.map((one) => {
      if (one.status === "rejected") throw one.reason;
      return one.value;
    }),
  };
}

/** One layer that gives the outputs of all, one after the other. */
function stack(layers: Dense[]): Dense {
  const outputs = layers.reduce((sum, layer) => sum + layer.outputs, 0);
  const { inputs } = layers[0]!;
  const weights = new Float32Array(inputs * outputs);
  const bias = new Float32Array(outputs);
  let row = 0;
  for (const layer of layers) {
    weights.set(layer.weights, row * inputs);
    if (layer.bias) bias.set(layer.bias, row);
    row += layer.outputs;
  }
  return { inputs, outputs, weights, bias };
}

/** The embedding without the inputs that are the same in every position. They are in `places`. */
function planesOnly({ inputs, outputs, weights }: Dense): Dense {
  const kept = new Float32Array(PLANES * outputs);
  for (let output = 0; output < outputs; output++) {
    kept.set(weights.subarray(output * inputs, output * inputs + PLANES), output * PLANES);
  }
  return { inputs: PLANES, outputs, weights: kept };
}

/**
 * What the embedding adds for every square before the activation, then the factors and additions after it. Behind the
 * planes the network gets 64 numbers that say which squares a queen or a knight reaches from this one: 1, or -1 for
 * itself.
 */
function places({ width, embedding, gate }: Net): Float32Array {
  const size = SQUARES * width;
  const result = new Float32Array(size * 3).fill(1, size, size * 2);
  for (let square = 0; square < SQUARES; square++) {
    for (let output = 0; output < width; output++) {
      const at = square * width + output;
      const row = output * embedding.inputs + PLANES;
      let sum = embedding.bias?.[output] ?? 0;
      for (let other = 0; other < SQUARES; other++) {
        if (other === square) sum -= embedding.weights[row + other]!;
        else if (reaches(square, other)) sum += embedding.weights[row + other]!;
      }
      result[at] = sum;
      if (!gate) continue;
      result[size + at] = gate.factor[output * SQUARES + square]!;
      result[size * 2 + at] = gate.add[output * SQUARES + square]!;
    }
  }
  return result;
}
