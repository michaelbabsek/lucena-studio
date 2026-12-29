// What every engine on the graphics processor needs: the device, buffers, readable errors.

/** `GPUBufferUsage` and `GPUMapMode`, which the type definitions of TypeScript do not have. */
export const USAGE = { MAP_READ: 0x1, COPY_SRC: 0x4, COPY_DST: 0x8, UNIFORM: 0x40, STORAGE: 0x80 } as const;
const MODE_READ = 0x1;

export interface Gpu {
  device: GPUDevice;
  /** For people, such as "Apple GPU". */
  name: string;
  /** Does work on the device. Fails with a sentence for people if memory runs out, the work is wrong or the device goes away. */
  run: <T>(work: () => T | Promise<T>) => Promise<T>;
  /** Fails when the device goes away, which can happen at any time. */
  lost: Promise<never>;
}

/** The window of the engine has a text of its own for this. */
export const NO_GPU = "this browser gives no access to the graphics processor";

/** The best graphics processor there is, or one that is only imitated: much slower, but nothing else could calculate. */
export async function findAdapter(): Promise<GPUAdapter> {
  const ask = (options: GPURequestAdapterOptions) => navigator.gpu?.requestAdapter(options).catch(() => null);
  const adapter = (await ask({ powerPreference: "high-performance" })) ?? (await ask({ forceFallbackAdapter: true }));
  if (!adapter) throw new Error(NO_GPU);
  return adapter;
}

/** `needed`: bytes of the largest buffer. Without asking, a device allows only 128 MB, even if the processor can do more. */
export async function openGpu(needed = 0): Promise<Gpu> {
  const adapter = await findAdapter();
  const limits = ["maxBufferSize", "maxStorageBufferBindingSize"] as const;
  if (limits.some((limit) => adapter.limits[limit] < needed)) throw new Error("the network is too large for this graphics processor");
  // A device never gets less than the standard limits, so small wishes are left out.
  const wishes = limits.filter((limit) => needed > (limit === "maxBufferSize" ? 268_435_456 : 134_217_728));
  const device = await adapter.requestDevice({ requiredLimits: Object.fromEntries(wishes.map((limit) => [limit, needed])) });
  const lost = device.lost.then(({ message }): never => {
    throw new Error(`the graphics processor stopped working${message ? `: ${message}` : ""}`);
  });
  // Nobody may be waiting for it at that moment.
  lost.catch(() => {});
  return { device, name: gpuName(adapter.info), run: (work) => Promise.race([watched(device, work), lost]), lost };
}

const KINDS = ["validation", "internal", "out-of-memory"] as const;

async function watched<T>(device: GPUDevice, work: () => T | Promise<T>): Promise<T> {
  for (const kind of KINDS) device.pushErrorScope(kind);
  const [result] = await Promise.allSettled([(async () => work())()]);
  const [memory, ...others] = await Promise.all(KINDS.map(() => device.popErrorScope()));
  // Too large a buffer that is filled while it is made is a RangeError.
  if (memory || (result.status === "rejected" && result.reason instanceof RangeError)) throw new Error("the graphics processor has not enough free memory");
  const error = others.find((e) => e);
  if (error) throw new Error(`the graphics processor failed: ${error.message}`);
  if (result.status === "rejected") throw result.reason;
  return result.value;
}

const VENDORS: Record<string, string> = { amd: "AMD", apple: "Apple", arm: "ARM", imgtec: "Imagination", intel: "Intel", nvidia: "NVIDIA", qualcomm: "Qualcomm" };

/** Browsers tell the full name only sometimes. The version of Metal, which Apple's give as architecture, says nothing. */
export function gpuName({ vendor, architecture, description }: Pick<GPUAdapterInfo, "vendor" | "architecture" | "description">): string {
  if (description) return description;
  if (!vendor) return "GPU";
  const details = architecture && !architecture.startsWith("metal") ? ` (${architecture})` : "";
  return `${VENDORS[vendor] ?? vendor} GPU${details}`;
}

/** A buffer whose content is written in place, without a copy in between. `size` in bytes, a multiple of four. */
export function filled(device: GPUDevice, size: number, usage: GPUBufferUsageFlags, fill: (target: ArrayBuffer) => void): GPUBuffer {
  const buffer = device.createBuffer({ size, usage, mappedAtCreation: true });
  fill(buffer.getMappedRange());
  buffer.unmap();
  return buffer;
}

export const upload = (device: GPUDevice, values: Float32Array | Uint32Array, usage: GPUBufferUsageFlags): GPUBuffer =>
  filled(device, values.byteLength, usage, (target) => new Uint8Array(target).set(new Uint8Array(values.buffer, values.byteOffset, values.byteLength)));

/** Ends the work in `encoder` and reads the first bytes of buffers, one after the other. `staging` has room for all of them. */
export async function readBack(device: GPUDevice, encoder: GPUCommandEncoder, wanted: readonly (readonly [buffer: GPUBuffer, bytes: number])[], staging: GPUBuffer): Promise<Float32Array[]> {
  let end = 0;
  const parts = wanted.map(([buffer, bytes]) => {
    const start = end;
    encoder.copyBufferToBuffer(buffer, 0, staging, start, bytes);
    end += bytes;
    return [start, end] as const;
  });
  device.queue.submit([encoder.finish()]);
  await staging.mapAsync(MODE_READ, 0, end);
  const all = staging.getMappedRange(0, end);
  const values = parts.map((part) => new Float32Array(all.slice(...part)));
  staging.unmap();
  return values;
}
