// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { Checkpoint, tableOfContents } from "./checkpoint";

const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

/** What PyTorch writes for `{"a.weight": tensor of 2 x 3}`. */
const pickle = (rebuild = "torch._utils\n_rebuild_tensor_v2\n", kind = "torch\nFloatStorage\n") =>
  bytes(
    `\x80\x02}q\x00(X\x08\x00\x00\x00a.weightq\x01c${rebuild}q\x02((X\x07\x00\x00\x00storageq\x03c${kind}q\x04X\x01\x00\x00\x007q\x05X\x03\x00\x00\x00cpuq\x06K\x06tq\x07QK\x00K\x02K\x03\x86q\x08K\x03K\x01\x86q\x09\x89` +
      "ccollections\nOrderedDict\nq\x0a)Rq\x0btq\x0cRq\x0dr\xff\x01\x00\x00u.",
  );

/** An archive like that of PyTorch, without what nobody reads. */
function archive(files: [name: string, data: Uint8Array][], method = 0): ArrayBuffer {
  const parts: Uint8Array[] = [];
  const list: Uint8Array[] = [];
  const size = (all: Uint8Array[]) => all.reduce((sum, p) => sum + p.length, 0);
  const record = (length: number, fields: [at: number, value: number, bytes: 2 | 4][]) => {
    const view = new DataView(new ArrayBuffer(length));
    for (const [at, value, count] of fields) count === 2 ? view.setUint16(at, value, true) : view.setUint32(at, value, true);
    return new Uint8Array(view.buffer);
  };
  for (const [name, data] of files) {
    const at = size(parts);
    parts.push(record(30, [[0, 0x04034b50, 4], [26, name.length, 2]]), bytes(name), data);
    list.push(record(46, [[0, 0x02014b50, 4], [10, method, 2], [20, data.length, 4], [24, data.length, 4], [28, name.length, 2], [42, at, 4]]), bytes(name));
  }
  const end = record(22, [[0, 0x06054b50, 4], [12, size(list), 4], [16, size(parts), 4]]);
  return new Uint8Array([...parts, ...list, end].flatMap((p) => [...p])).buffer;
}

test("tables of tensors are read and nothing else", () => {
  const good = pickle();
  expect(tableOfContents(good).get("a.weight")).toEqual({ storage: "7", offset: 0, shape: [2, 3] });
  for (let end = 0; end < good.length; end++) expect(() => tableOfContents(good.subarray(0, end))).toThrow();
  expect(() => tableOfContents(pickle("os\nsystem\n"))).toThrow("not allowed");
  expect(() => tableOfContents(pickle("constructor\nname\n"))).toThrow("not allowed");
  expect(() => tableOfContents(pickle(undefined, "torch\nHalfStorage\n"))).toThrow("not allowed");
  // Instructions that build objects or import by a name from the stack are unknown.
  for (const op of ["\x80\x02}b.", "\x80\x04\x93.", "\x80\x02(i", "t.", "u.", "R.", "Q.", "\x80\x02\x85."]) expect(() => tableOfContents(bytes(op))).toThrow();
});

test("the numbers come from the archive, wherever they lie", () => {
  const numbers = new Uint8Array(Float32Array.of(1, 2, 3, 4, 5, 6).buffer);
  for (const folder of ["n", "ne", "net", "netw"]) {
    const files: [string, Uint8Array][] = [[`${folder}/data.pkl`, pickle()], [`${folder}/byteorder`, bytes("little")], [`${folder}/data/7`, numbers]];
    const { shape, values } = new Checkpoint(archive(files)).tensor("a.weight");
    expect([shape, [...values]]).toEqual([[2, 3], [1, 2, 3, 4, 5, 6]]);
    expect(() => new Checkpoint(archive(files)).tensor("b.weight")).toThrow("missing");
    expect(() => new Checkpoint(archive(files, 8))).toThrow("compressed");
    expect(() => new Checkpoint(archive([...files.slice(0, 2), [`${folder}/data/7`, numbers.subarray(4)]])).tensor("a.weight")).toThrow("outside");
    expect(() => new Checkpoint(archive([files[0] as [string, Uint8Array], [`${folder}/byteorder`, bytes("big")]]))).toThrow("byte order");
  }
  for (const file of [new ArrayBuffer(0), new ArrayBuffer(10), new ArrayBuffer(3000)]) expect(() => new Checkpoint(file)).toThrow("not a PyTorch file");
});
