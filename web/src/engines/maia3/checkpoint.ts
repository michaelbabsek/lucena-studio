// SPDX-License-Identifier: AGPL-3.0-only
// Reads the tensors of a PyTorch checkpoint: an uncompressed zip archive with a pickled table of contents.
//
// Pickle is a small programming language. Only the few instructions that describe a table of tensors are known here;
// everything else, above all calling any other function, is an error. Nothing from the file is executed.

const DIRECTORY_END = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_ENTRY = 0x04034b50;
/** The end record is 22 bytes, followed by a comment that the writer does not use. */
const TAIL = 1024;
const END_SIZE = 22;

export interface Tensor {
  shape: number[];
  /** Usually a view into the file, not a copy. */
  values: Float32Array;
}
interface Place {
  storage: string;
  offset: number;
  shape: number[];
}

export class Checkpoint {
  private readonly view: DataView;
  /** Position of the local header and size, by the name inside the archive. */
  private readonly entries: Map<string, [start: number, size: number]>;
  private readonly folder: string;
  private readonly tensors: Map<string, Place>;

  constructor(private readonly file: ArrayBuffer) {
    this.view = new DataView(file);
    this.entries = directory(this.view);
    const table = [...this.entries.keys()].find((name) => name.endsWith("/data.pkl"));
    if (!table) throw new Error("no table of contents");
    this.folder = table.slice(0, -"data.pkl".length);
    if (new TextDecoder().decode(this.read(`${this.folder}byteorder`)) !== "little") throw new Error("unsupported byte order");
    this.tensors = tableOfContents(this.read(table));
  }

  has(name: string): boolean {
    return this.tensors.has(name);
  }

  tensor(name: string): Tensor {
    const place = this.tensors.get(name);
    if (!place) throw new Error(`${name} is missing`);
    const { storage, offset, shape } = place;
    const raw = this.read(`${this.folder}data/${storage}`);
    const count = shape.reduce((a, b) => a * b, 1);
    if (raw.length % 4 || (offset + count) * 4 > raw.length) throw new Error("tensor outside its storage");
    const start = raw.byteOffset + offset * 4;
    // PyTorch puts the numbers at multiples of 64 bytes; only numbers elsewhere need a copy.
    const values = start % 4 ? new Float32Array(this.file.slice(start, start + count * 4)) : new Float32Array(this.file, start, count);
    return { shape, values };
  }

  private read(name: string): Uint8Array {
    const entry = this.entries.get(name);
    if (!entry) throw new Error(`${name} is missing`);
    const [at, size] = entry;
    if (at + 30 > this.view.byteLength || this.view.getUint32(at, true) !== LOCAL_ENTRY) throw new Error("damaged archive");
    const start = at + 30 + this.view.getUint16(at + 26, true) + this.view.getUint16(at + 28, true);
    if (start + size > this.view.byteLength) throw new Error("the file ends too early");
    return new Uint8Array(this.file, start, size);
  }
}

function directory(view: DataView): Map<string, [number, number]> {
  let end = view.byteLength - END_SIZE;
  const first = Math.max(0, view.byteLength - TAIL);
  while (end >= first && view.getUint32(end, true) !== DIRECTORY_END) end--;
  if (end < first) throw new Error("not a PyTorch file");
  const entries = new Map<string, [number, number]>();
  let at = view.getUint32(end + 16, true);
  while (at + 46 <= end && view.getUint32(at, true) === DIRECTORY_ENTRY) {
    const [method, packed, size] = [view.getUint16(at + 10, true), view.getUint32(at + 20, true), view.getUint32(at + 24, true)];
    if (method !== 0 || packed !== size) throw new Error("compressed archives are not supported");
    const [name, extra, comment] = [28, 30, 32].map((o) => view.getUint16(at + o, true)) as [number, number, number];
    if (at + 46 + name > end) throw new Error("damaged archive");
    entries.set(new TextDecoder().decode(new Uint8Array(view.buffer, view.byteOffset + at + 46, name)), [view.getUint32(at + 42, true), size]);
    at += 46 + name + extra + comment;
  }
  return entries;
}

type Value =
  | string
  | number
  | false
  | Value[]
  | { is: "rebuild" | "floats" | "hooks" | "table" }
  | { is: "storage"; key: string }
  | { is: "tensor"; place: Place };

const NAMES: Record<string, Value> = {
  "torch._utils._rebuild_tensor_v2": { is: "rebuild" },
  "torch.FloatStorage": { is: "floats" },
  // Only ever used for an empty one.
  "collections.OrderedDict": { is: "hooks" },
};
const kind = (value: Value | undefined) => (typeof value === "object" && !Array.isArray(value) ? value.is : undefined);
const damaged = () => new Error("damaged table of contents");

export function tableOfContents(pickle: Uint8Array): Map<string, Place> {
  const view = new DataView(pickle.buffer, pickle.byteOffset, pickle.byteLength);
  const text = new TextDecoder("utf-8", { fatal: true });
  let at = 0;
  const take = (count: number) => {
    if (at + count > pickle.length) throw new Error("the table of contents ends too early");
    at += count;
    return at - count;
  };
  const byte = () => view.getUint8(take(1));
  const u32 = () => view.getUint32(take(4), true);
  const string = (count: number) => {
    const start = take(count);
    return text.decode(pickle.subarray(start, start + count));
  };
  const line = () => {
    const end = pickle.indexOf(10, at);
    const found = string((end < 0 ? pickle.length : end) - at);
    take(1);
    return found;
  };

  const stack: Value[] = [];
  const marks: number[] = [];
  const memo = new Map<number, Value>();
  const tensors = new Map<string, Place>();
  const split = (start: number | undefined) => {
    if (start === undefined || start < 0 || start > stack.length) throw damaged();
    return stack.splice(start);
  };
  const known = (value: Value | undefined): Value => {
    if (value === undefined) throw damaged();
    return value;
  };
  for (;;) {
    const op = byte();
    switch (op) {
      case 0x80:
        byte();
        break;
      case 0x7d: // }
        stack.push({ is: "table" });
        break;
      case 0x28: // (
        marks.push(stack.length);
        break;
      case 0x29: // )
        stack.push([]);
        break;
      case 0x58: // X
        stack.push(string(u32()));
        break;
      case 0x4a: // J
        stack.push(view.getInt32(take(4), true));
        break;
      case 0x4b: // K
        stack.push(byte());
        break;
      case 0x4d: // M
        stack.push(view.getUint16(take(2), true));
        break;
      case 0x89:
        stack.push(false);
        break;
      case 0x63: { // c
        const name = `${line()}.${line()}`;
        if (!Object.hasOwn(NAMES, name)) throw new Error(`${name} is not allowed in a network`);
        stack.push(known(NAMES[name]));
        break;
      }
      case 0x71: // q
      case 0x72: // r
        memo.set(op === 0x71 ? byte() : u32(), known(stack.at(-1)));
        break;
      case 0x68: // h
      case 0x6a: // j
        stack.push(known(memo.get(op === 0x68 ? byte() : u32())));
        break;
      case 0x74: // t
        stack.push(split(marks.pop()));
        break;
      case 0x85:
      case 0x86:
      case 0x87:
        stack.push(split(stack.length - (op - 0x84)));
        break;
      case 0x51: { // Q
        const id = stack.pop();
        if (!Array.isArray(id)) throw damaged();
        const [what, type, key, where, count] = id;
        if (id.length !== 5 || kind(type) !== "floats" || typeof key !== "string" || typeof where !== "string" || typeof count !== "number") throw new Error("only 32 bit numbers are supported");
        if (what !== "storage" || !/^\d+$/.test(key)) throw damaged();
        stack.push({ is: "storage", key });
        break;
      }
      case 0x52: { // R
        const [args, called] = [stack.pop(), stack.pop()];
        if (!Array.isArray(args)) throw damaged();
        if (kind(called) === "hooks" && !args.length) stack.push({ is: "hooks" });
        else if (kind(called) === "rebuild") stack.push({ is: "tensor", place: tensor(args) });
        else throw damaged();
        break;
      }
      case 0x75: { // u
        const items = split(marks.pop());
        for (let i = 0; i < items.length; i += 2) {
          const [name, value] = [items[i], items[i + 1]];
          if (typeof name !== "string" || typeof value !== "object" || Array.isArray(value) || value.is !== "tensor") throw new Error("the file contains something else than tensors");
          tensors.set(name, value.place);
        }
        break;
      }
      case 0x2e: // .
        return tensors;
      default:
        throw new Error(`instruction 0x${op.toString(16)} is not allowed in a network`);
    }
  }
}

function tensor(args: Value[]): Place {
  const [storage, offset, shape, strides, gradient, hooks] = args;
  if (args.length !== 6 || typeof storage !== "object" || Array.isArray(storage) || storage.is !== "storage" || !isSize(offset) || gradient !== false || kind(hooks) !== "hooks") throw new Error("unknown kind of tensor");
  if (!isSizes(shape) || !isSizes(strides) || shape.length !== strides.length) throw new Error("damaged tensor");
  let step = 1;
  for (let i = shape.length - 1; i >= 0; i--) {
    if (strides[i] !== step) throw new Error("the numbers of a tensor are not in order");
    step *= shape[i] as number;
  }
  if (!Number.isSafeInteger(step)) throw new Error("tensor too large");
  return { storage: storage.key, offset, shape };
}
const isSize = (value: Value | undefined): value is number => typeof value === "number" && value >= 0;
const isSizes = (value: Value | undefined): value is number[] => Array.isArray(value) && value.every(isSize);
