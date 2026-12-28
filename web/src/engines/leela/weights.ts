// Reads the network files of Lc0: gzip around a protobuf message (`Net` in net.proto of lczero-common). Every layer is a
// list of 16 bit numbers between a smallest and a largest value.

const MAGIC = 0x1c0;

/** The fields of a protobuf message. Nested messages are only read when somebody asks for them. */
export class Message {
  private readonly fields = new Map<number, (number | Uint8Array)[]>();

  constructor(bytes: Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 0;
    const varint = () => {
      let value = 0;
      for (let factor = 1; ; factor *= 128) {
        const byte = bytes[at++];
        if (byte === undefined || factor > 2 ** 63) throw damaged();
        value += (byte & 127) * factor;
        if (byte < 128) return value;
      }
    };
    while (at < bytes.length) {
      const key = varint();
      const kind = key % 8;
      let value: number | Uint8Array;
      if (kind === 0) value = varint();
      else if (kind === 2 || kind === 1) {
        const size = kind === 1 ? 8 : varint();
        if (at + size > bytes.length) throw damaged();
        value = bytes.subarray(at, at + size);
        at += size;
      } else if (kind === 5) {
        if (at + 4 > bytes.length) throw damaged();
        value = view.getUint32(at, true);
        at += 4;
      } else throw damaged();
      const field = Math.floor(key / 8);
      const list = this.fields.get(field);
      if (list) list.push(value);
      else this.fields.set(field, [value]);
    }
  }

  has(field: number): boolean {
    return this.fields.has(field);
  }

  number(field: number): number {
    const value = this.fields.get(field)?.at(-1) ?? 0;
    if (typeof value !== "number") throw damaged();
    return value;
  }

  bytes(field: number): Uint8Array {
    const value = this.fields.get(field)?.at(-1) ?? new Uint8Array();
    if (typeof value === "number") throw damaged();
    return value;
  }

  message(field: number): Message {
    return new Message(this.bytes(field));
  }

  messages(field: number): Message[] {
    return (this.fields.get(field) ?? []).map((value) => {
      if (typeof value === "number") throw damaged();
      return new Message(value);
    });
  }

  /** The numbers of a layer, which must be `size` many. */
  layer(field: number, size: number): Float32Array {
    const layer = this.message(field);
    const params = layer.bytes(3);
    if (params.length !== size * 2) {
      throw new Error(`Layer ${field} of the network has ${params.length / 2} numbers instead of ${size}`);
    }
    const min = float(layer.number(1));
    const range = float(layer.number(2)) - min;
    // The copy starts at an even address, which the file does not promise.
    const steps = new Uint16Array(params.slice().buffer);
    const values = new Float32Array(size);
    for (let i = 0; i < size; i++) values[i] = (steps[i]! / 0xffff) * range + min;
    return values;
  }

  /** How many numbers a layer has. */
  size(field: number): number {
    return this.message(field).bytes(3).length / 2;
  }
}

const refuse = (why: string) => new Error(`This network of Lc0 cannot be used here: ${why}`);
const damaged = () => new Error("The network file is damaged");
const bits = new DataView(new ArrayBuffer(4));
function float(pattern: number): number {
  bits.setUint32(0, pattern);
  return bits.getFloat32(0);
}

export type Activation = "none" | "relu" | "relu2" | "mish" | "swish" | "selu";

/** A matrix with a row for every output, and what is added to the outputs. */
export interface Dense {
  inputs: number;
  outputs: number;
  weights: Float32Array;
  bias?: Float32Array;
}

export interface Norm {
  scale: Float32Array;
  shift: Float32Array;
}

export interface Smolgen {
  compress: Dense;
  dense1: Dense;
  norm1: Norm;
  dense2: Dense;
  norm2: Norm;
}

export interface Encoder {
  q: Dense;
  k: Dense;
  v: Dense;
  join: Dense;
  smolgen: Smolgen;
  norm1: Norm;
  dense1: Dense;
  dense2: Dense;
  norm2: Norm;
}

/** A transformer with "smolgen" attention and heads for moves, result and moves left. */
export interface Net {
  /** Numbers per square. */
  width: number;
  heads: number;
  activation: Activation;
  smolgenActivation: Activation;
  ffnActivation: Activation;
  embedding: Dense;
  /** For every number of a square 64 values, one per square. */
  gate?: { factor: Float32Array; add: Float32Array };
  encoders: Encoder[];
  /** Turns the numbers of one head into 64 * 64 additions to its attention. */
  smolgen: Dense;
  policy: { embedding: Dense; from: Dense; to: Dense; promotion: Float32Array };
  value: { embedding: Dense; dense1: Dense; dense2: Dense };
  movesLeft?: { embedding: Dense; dense1: Dense; dense2: Dense };
}

/** Activations by their number in `NetworkFormat.ActivationFunction`. */
const ACTIVATIONS: Record<number, Activation> = {
  1: "mish",
  2: "relu",
  3: "none",
  6: "selu",
  7: "swish",
  8: "relu2",
};

/** Reads an unpacked network file. Everything but the kind of network described by `Net` is refused. */
export function parseNet(bytes: Uint8Array): Net {
  const file = new Message(bytes);
  if (file.number(1) !== MAGIC) throw new Error("This is not a network of Lc0");
  const format = file.message(4);
  const kind = format.message(2);
  const weights = file.message(10);
  // Files from before this kind of network had a number say SE networks (4) and leave two activations to the reader, as
  // FixOlderWeightsFile of Lc0 knows.
  const old = kind.number(3) === 4 && weights.has(27);
  const demand = (what: string, field: number, wanted: number) => {
    const found = kind.number(field);
    if (found !== wanted) throw refuse(`${what} of kind ${found}`);
  };
  if (format.number(1) !== 1) throw refuse("unknown numbers");
  demand("input", 1, 1);
  demand("result", 2, 2);
  if (!old) demand("structure", 3, 6);
  demand("policy", 4, 3);
  demand("value", 5, 2);
  if (kind.number(6) > 1) demand("moves left", 6, 1);
  if (kind.number(7) > 1) demand("activation", 7, 1);
  if (kind.has(10)) demand("embedding", 10, 1);
  const activation: Activation = kind.number(7) === 1 ? "mish" : "relu";
  const special = (field: number, before: Activation): Activation => {
    if (old) return before;
    const id = kind.number(field);
    const found = id === 0 ? activation : ACTIVATIONS[id];
    if (!found) throw refuse(`activation ${id}`);
    return found;
  };

  const encoders = weights.messages(27);
  const width = weights.size(26);
  const heads = weights.number(28);
  if (weights.has(2)) throw refuse("convolutions before the attention");
  if (weights.has(21)) throw refuse("attention layers for the policy");
  if (!encoders.length || !width || !heads) throw refuse("no attention layers");
  if (!weights.has(35)) throw refuse("no smolgen");

  /** The layer with its weights in `field` and what is added in `field + 1`. */
  const dense = (from: Message, field: number, inputs: number): Dense => {
    const outputs = from.size(field + 1);
    return { inputs, outputs, weights: from.layer(field, inputs * outputs), bias: from.layer(field + 1, outputs) };
  };
  const norm = (from: Message, field: number, size: number): Norm => ({
    scale: from.layer(field, size),
    shift: from.layer(field + 1, size),
  });

  let perHead = 0;
  const layers = encoders.map((layer): Encoder => {
    const mha = layer.message(1);
    const ffn = layer.message(4);
    if (!mha.has(9)) throw refuse("a layer without smolgen");
    if (mha.has(10) || mha.has(11) || mha.has(12)) throw refuse("relative positions");
    const maker = mha.message(9);
    const q = dense(mha, 1, width);
    const k = dense(mha, 3, width);
    const v = dense(mha, 5, width);
    if (q.outputs !== k.outputs || q.outputs !== v.outputs || q.outputs % (heads * 4)) throw refuse("uneven heads");
    const narrow = maker.size(1) / width;
    const compress: Dense = { inputs: width, outputs: narrow, weights: maker.layer(1, narrow * width) };
    const dense1 = dense(maker, 2, narrow * 64);
    const dense2 = dense(maker, 6, dense1.outputs);
    if (perHead && dense2.outputs !== perHead * heads) throw refuse("uneven smolgen");
    perHead = dense2.outputs / heads;
    const ffn1 = dense(ffn, 1, width);
    return {
      q,
      k,
      v,
      join: dense(mha, 7, q.outputs),
      smolgen: {
        compress,
        dense1,
        norm1: norm(maker, 4, dense1.outputs),
        dense2,
        norm2: norm(maker, 8, dense2.outputs),
      },
      norm1: norm(layer, 2, width),
      dense1: ffn1,
      dense2: dense(ffn, 3, ffn1.outputs),
      norm2: norm(layer, 5, width),
    };
  });

  const policy = dense(weights, 4, width);
  const from = dense(weights, 17, policy.outputs);
  const to = dense(weights, 19, policy.outputs);
  if (from.outputs !== to.outputs) throw refuse("uneven policy");
  const value = dense(weights, 29, width);
  const value1 = dense(weights, 7, value.outputs * 64);
  const net: Net = {
    width,
    heads,
    activation,
    smolgenActivation: special(8, "swish"),
    ffnActivation: special(9, "relu2"),
    embedding: dense(weights, 25, 112 + 64),
    encoders: layers,
    smolgen: { inputs: perHead, outputs: 64 * 64, weights: weights.layer(35, perHead * 64 * 64) },
    policy: { embedding: policy, from, to, promotion: weights.layer(22, from.outputs * 4) },
    value: { embedding: value, dense1: value1, dense2: dense(weights, 9, value1.outputs) },
  };
  if (net.value.dense2.outputs !== 3) throw refuse("no win, draw and loss");
  if (weights.has(33) && weights.has(34)) {
    net.gate = { factor: weights.layer(33, width * 64), add: weights.layer(34, width * 64) };
  }
  if (kind.number(6) === 1) {
    const embedding = dense(weights, 31, width);
    const dense1 = dense(weights, 13, embedding.outputs * 64);
    net.movesLeft = { embedding, dense1, dense2: dense(weights, 15, dense1.outputs) };
  }
  return net;
}

/** Loads a file and unpacks it if it is packed. `onProgress` hears the share from 0 to 1. */
export async function download(url: string, onProgress: (share: number) => void): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`The network could not be loaded (${response.status})`);
  // With a Content-Encoding the length is that of the packed file, but the bytes arrive unpacked.
  const total = response.headers.has("content-encoding") ? 0 : Number(response.headers.get("content-length") ?? 0);
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    if (total) onProgress(Math.min(size / total, 1));
  }
  onProgress(1);
  const file = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    file.set(chunk, at);
    at += chunk.length;
  }
  return file[0] === 0x1f && file[1] === 0x8b ? unpack(file) : file;
}

export async function unpack(file: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const stream = new Response(file).body!.pipeThrough(new DecompressionStream("gzip"));
  try {
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    throw damaged();
  }
}
