import { expect, it } from "vitest";
import type { EngineInfo } from "./api";
import { FIXED, atStrength, humanModels, modelOf, modernise, nameWith } from "./strength";

const policy = (id: string, name: string, rating: number | null, elo: [number, number] | null): EngineInfo => ({ id, name, family: "maia", kind: "policy", rating, elo });
const engines: EngineInfo[] = [
  { id: "stockfish", name: "Stockfish 18", family: "stockfish", kind: "search", rating: null, elo: null },
  policy("maia3-79m", "Maia 3 79M", null, [600, 2600]),
  policy("maia3-5m", "Maia 3 5M", null, [600, 2600]),
  policy("maia-1900", "Maia 1900", 1900, null),
  policy("maia-1100", "Maia 1100", 1100, null),
];

it("offers adjustable networks first and the fixed ones as one model", () => {
  const models = humanModels(engines);
  expect(models.map((m) => [m.id, m.min, m.max])).toEqual([["maia3-79m", 600, 2600], ["maia3-5m", 600, 2600], [FIXED, 1100, 1900]]);
  expect(modelOf(models, "maia-1900")?.id).toBe(FIXED);
  expect(modelOf(models, "stockfish")).toBeUndefined();
  expect(humanModels(engines.slice(0, 1))).toEqual([]);
});

it("stays within what a model can do", () => {
  const [large, , fixed] = humanModels(engines);
  expect(atStrength(large!, 2350)).toEqual({ engine: "maia3-79m", elo: 2350 });
  expect(atStrength(large!, 3000).elo).toBe(2600);
  expect(atStrength(fixed!, 2600)).toEqual({ engine: "maia-1900", elo: 1900 });
  expect(nameWith(engines[1]!, 2350)).toBe("Maia 3 (2350)");
  expect(nameWith(engines[3]!, 2350)).toBe("Maia 1900");
});

it("moves saved windows to the new network and keeps their strength", () => {
  const saved = { panels: { a: { params: { kind: "engine", engine: "maia-1700", board: 2 } }, b: { params: { kind: "engine", engine: "stockfish" } } } };
  expect(modernise(saved)).toEqual({ panels: { a: { params: { kind: "engine", engine: "maia3-79m", elo: 1700, board: 2 } }, b: { params: { kind: "engine", engine: "stockfish" } } } });
});
