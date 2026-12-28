import { expect, test, vi } from "vitest";
import { gpuName, openGpu } from "./gpu";

test("the name of the graphics processor is readable", () => {
  expect(gpuName({ vendor: "apple", architecture: "metal-3", description: "" })).toBe("Apple GPU");
  expect(gpuName({ vendor: "nvidia", architecture: "lovelace", description: "" })).toBe("NVIDIA GPU (lovelace)");
  expect(gpuName({ vendor: "intel", architecture: "xe", description: "Intel Arc A770" })).toBe("Intel Arc A770");
  expect(gpuName({ vendor: "", architecture: "", description: "" })).toBe("GPU");
});

test("what goes wrong on the graphics processor becomes a sentence", async () => {
  let errors: ({ message: string } | null)[] = [];
  let lose = (_: { message: string }) => {};
  const device = { lost: new Promise((done) => (lose = done)), pushErrorScope: () => {}, popErrorScope: async () => errors.shift() ?? null };
  const wishes: unknown[] = [];
  const adapter = { limits: { maxBufferSize: 4e9, maxStorageBufferBindingSize: 2e8 }, info: { vendor: "amd" }, requestDevice: async (wish: unknown) => (wishes.push(wish), device) };
  vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => adapter } });
  await expect(openGpu(3e8)).rejects.toThrow("too large");
  const { run } = await openGpu(1.5e8);
  expect(wishes).toEqual([{ requiredLimits: { maxStorageBufferBindingSize: 1.5e8 } }]);
  expect(await run(() => 1)).toBe(1);
  // The scopes end in reverse order: the one for memory was opened last.
  const failing = (scopes: typeof errors) => ((errors = scopes), run(() => 1));
  await expect(failing([{ message: "x" }])).rejects.toThrow("has not enough free memory");
  await expect(failing([null, { message: "wrong size" }])).rejects.toThrow("failed: wrong size");
  await expect(run(() => { throw new RangeError("too much"); })).rejects.toThrow("has not enough free memory");
  await expect(run(() => { throw new Error("own"); })).rejects.toThrow("own");
  const waiting = run(() => new Promise(() => {}));
  lose({ message: "unplugged" });
  await expect(waiting).rejects.toThrow("stopped working: unplugged");
  vi.unstubAllGlobals();
});
