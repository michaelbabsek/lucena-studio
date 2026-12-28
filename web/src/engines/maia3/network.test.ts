// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { type Ends, REACH, STEPS, bellTable, blocksOfFour, moveScores, networkInput } from "./network";

test("share of the normal distribution", () => {
  const table = bellTable();
  // Values of the standard normal table.
  for (const [x, want] of [[0, 0.5], [1, 0.8413448], [2, 0.9772499], [-0.5, 0.30853754], [3, 0.9986501], [-6, 0]] as const) expect(table[2 * (x + REACH) * STEPS]).toBeCloseTo(want, 6);
});

test("the matrix is written in blocks", () => {
  const out = new Float32Array(32);
  blocksOfFour({ outputs: 4, inputs: 8, values: Float32Array.from({ length: 32 }, (_, i) => i) }, out);
  expect([...out]).toEqual([0, 1, 2, 3, 8, 9, 10, 11, 16, 17, 18, 19, 24, 25, 26, 27, 4, 5, 6, 7, 12, 13, 14, 15, 20, 21, 22, 23, 28, 29, 30, 31]);
});

const ends: Ends = { eloLow: Float32Array.of(1, 0), eloHigh: Float32Array.of(0, 1), promotion: { outputs: 4, inputs: 4, values: Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1) } };

test("every square gets its planes and twice the strength", () => {
  const planes = new Uint8Array(64 * 96);
  planes[96 + 5] = 1;
  const input = networkInput(ends, planes, 2000);
  expect(input).toHaveLength(64 * 100);
  expect(input[100 + 5]).toBe(1);
  for (const [i, want] of [0.4, 0.6, 0.4, 0.6].entries()) expect(input[63 * 100 + 96 + i]).toBeCloseTo(want);
  expect([...networkInput(ends, planes, 9000).slice(96, 98)]).toEqual([1, 0]);
});

test("a promotion adds to the score of the pawn's move", () => {
  const [from, to] = [new Float32Array(64 * 4), new Float32Array(64 * 4)];
  from[49 * 4] = 6; // b7
  to.set([1, 0, 0, 0.5], 58 * 4); // c8
  const scores = moveScores(ends, from, to);
  expect(scores[49 * 64 + 58]).toBe(3);
  expect([...scores.slice(4096 + 32 + 2 * 4, 4096 + 32 + 3 * 4)]).toEqual([5, 3, 3, 4]);
});
