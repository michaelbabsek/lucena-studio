import { describe, expect, it } from "vitest";
import { arrange, softmax, toHalf } from "./network";

describe("numbers for the graphics processor", () => {
  it("rounds to 16 bits", () => {
    expect([0, -0, 1, -2, 65504, 1e6, -1e6].map(toHalf)).toEqual([0, 0x8000, 0x3c00, 0xc000, 0x7bff, 0x7c00, 0xfc00]);
    // Half way between two numbers the even one wins, also below the normal numbers and at a new power of two.
    expect([1 + 2 ** -11, 1 + 3 * 2 ** -11, 2 - 2 ** -12].map(toHalf)).toEqual([0x3c00, 0x3c02, 0x4000]);
    expect([2 ** -24, 2 ** -25, 3 * 2 ** -25, 2 ** -14].map(toHalf)).toEqual([1, 0, 2, 0x400]);
  });

  it("arranges a matrix in blocks of four by four", () => {
    const weights = Float32Array.from({ length: 15 }, (_, i) => i + 1);
    const blocks = arrange({ inputs: 5, outputs: 3, weights });
    expect([...blocks]).toEqual([1, 6, 11, 0, 2, 7, 12, 0, 3, 8, 13, 0, 4, 9, 14, 0, 5, 10, 15, 0, ...Array(12).fill(0)]);
  });

  it("makes shares that add up to one", () => {
    const [a, b] = softmax(new Float32Array([1000, 1000 + Math.log(3)]), 1);
    expect(a).toBeCloseTo(0.25, 4);
    expect(b).toBeCloseTo(0.75, 4);
    expect(softmax(new Float32Array([0, 2 * Math.log(3)]), 2)[1]).toBeCloseTo(0.75, 5);
    expect(softmax(new Float32Array(), 1)).toHaveLength(0);
  });
});
