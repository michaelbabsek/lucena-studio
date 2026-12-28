import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { Message, parseNet, unpack } from "./weights";

const varint = (value: number): number[] => (value < 128 ? [value] : [(value % 128) + 128, ...varint(Math.floor(value / 128))]);
const number = (field: number, value: number) => [...varint(field * 8), ...varint(value)];
const bytes = (field: number, content: number[]) => [...varint(field * 8 + 2), ...varint(content.length), ...content];
const fixed = (field: number, content: ArrayBuffer) => [...varint(field * 8 + 5), ...new Uint8Array(content)];
const float = (field: number, value: number) => fixed(field, new Float32Array([value]).buffer);
const layer = (field: number, min: number, max: number, steps: number[]) =>
  bytes(field, [...float(1, min), ...float(2, max), ...bytes(3, [...new Uint8Array(new Uint16Array(steps).buffer)])]);
const magic = fixed(1, new Uint32Array([0x1c0]).buffer);
/** A file with these kinds of input, output, network, policy, value, moves left and activation. */
const file = (...kinds: number[]) =>
  new Uint8Array([...magic, ...bytes(4, [...number(1, 1), ...bytes(2, kinds.flatMap((kind, i) => number(i + 1, kind)))])]);

describe("network files", () => {
  it("reads numbers, messages and repeated fields", () => {
    const message = new Message(new Uint8Array([...number(1, 300), ...bytes(2, number(3, 7)), ...bytes(2, number(3, 8))]));
    expect(message.number(1)).toBe(300);
    expect(message.messages(2).map((one) => one.number(3))).toEqual([7, 8]);
    expect(message.has(5)).toBe(false);
  });

  it("spreads the steps of a layer between its smallest and largest value", () => {
    const message = new Message(new Uint8Array(layer(1, -1, 3, [0, 0xffff, 0x3333])));
    expect(message.size(1)).toBe(3);
    const values = message.layer(1, 3);
    expect(values[0]).toBe(-1);
    expect(values[1]).toBe(3);
    expect(values[2]).toBeCloseTo(-0.2, 6);
    expect(() => message.layer(1, 4)).toThrow("3 numbers instead of 4");
  });

  it("refuses files that are cut off", () => {
    expect(() => new Message(new Uint8Array(bytes(1, [1, 2, 3]).slice(0, -1)))).toThrow("damaged");
    expect(() => new Message(new Uint8Array([0x80]))).toThrow("damaged");
  });

  it("says why a file cannot be used", () => {
    expect(() => parseNet(new Uint8Array(number(1, 3)))).toThrow("not a network of Lc0");
    expect(() => parseNet(file(1, 2, 4, 2, 2, 1, 0))).toThrow("structure of kind 4");
    expect(() => parseNet(file(5, 2, 6, 3, 2, 1, 1))).toThrow("input of kind 5");
    expect(() => parseNet(file(1, 2, 6, 3, 2, 1, 1))).toThrow("no attention layers");
  });

  it("unpacks gzip", async () => {
    const packed = new Uint8Array(gzipSync(new Uint8Array([1, 2, 3])));
    expect([...(await unpack(packed))]).toEqual([1, 2, 3]);
    await expect(unpack(packed.slice(0, 12))).rejects.toThrow("damaged");
  });
});
