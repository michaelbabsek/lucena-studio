import { expect, it } from "vitest";
import type { EngineInfo } from "./api";
import { atStrength, humanModels, modelOf, modernise, nameWith } from "./strength";

const policy = (id: string, name: string): EngineInfo => ({ id, name, family: "maia", kind: "policy", elo: [600, 2600] });
const engines: EngineInfo[] = [
  { id: "stockfish", name: "Stockfish 18", family: "stockfish", kind: "search", elo: null },
  policy("maia3-79m", "Maia 3 79M"),
  policy("maia3-5m", "Maia 3 5M"),
];

it("offers the networks that imitate people", () => {
  const models = humanModels(engines);
  expect(models.map((m) => [m.id, m.min, m.max])).toEqual([["maia3-79m", 600, 2600], ["maia3-5m", 600, 2600]]);
  expect(modelOf(models, "maia3-5m")?.name).toBe("Maia 3 5M");
  expect(modelOf(models, "stockfish")).toBeUndefined();
  expect(humanModels(engines.slice(0, 1))).toEqual([]);
});

it("stays within what a model can do", () => {
  const [large] = humanModels(engines);
  expect(atStrength(large!, 2350)).toEqual({ engine: "maia3-79m", elo: 2350 });
  expect(atStrength(large!, 3000).elo).toBe(2600);
  expect(nameWith(engines[1]!, 2350)).toBe("Maia 3 (2350)");
  expect(nameWith(engines[0]!, 2350)).toBe("Stockfish 18");
});

it("moves saved windows to the new network and keeps their strength", () => {
  const saved = { panels: { a: { params: { kind: "engine", engine: "maia-1700", board: 2 } }, b: { params: { kind: "engine", engine: "stockfish" } } } };
  expect(modernise(saved)).toEqual({ panels: { a: { params: { kind: "engine", engine: "maia3-79m", elo: 1700, board: 2 } }, b: { params: { kind: "engine", engine: "stockfish" } } } });
  // As the version with both networks saved them, and settings that never named a strength.
  expect(modernise({ engine: "maia-1500", human: "maia-1500", elo: 1500 })).toEqual({ engine: "maia3-79m", human: "maia3-79m", elo: 1500 });
  expect(modernise({ engine: "maia-1", depth: 5 })).toEqual({ engine: "maia3-79m", depth: 5 });
  expect(modernise(null)).toBeNull();
});
