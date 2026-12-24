// Networks that imitate people of a certain rating: which there are, and how their strength is chosen.
import type { EngineInfo } from "./api";

/** The networks of Maia 1 have one strength each and appear as one model. The server knows them by this name, too. */
export const FIXED = "maia-1";
export const DEFAULT_ELO = 1500;
const STEP = 50;

export interface Model {
  id: string;
  name: string;
  min: number;
  max: number;
  step: number;
  /** Engines of a model with fixed strengths. */
  fixed?: EngineInfo[];
}

/** Adjustable networks in the order of the engine list, which begins with the best one, then the fixed ones. */
export function humanModels(engines: EngineInfo[]): Model[] {
  const policy = engines.filter((e) => e.kind === "policy");
  const models: Model[] = policy.flatMap((e) => (e.elo ? [{ id: e.id, name: e.name, min: e.elo[0], max: e.elo[1], step: STEP }] : []));
  const fixed = policy.filter((e) => e.rating !== null).sort((a, b) => (a.rating ?? 0) - (b.rating ?? 0));
  const [first, last] = [fixed[0]?.rating, fixed.at(-1)?.rating];
  if (first && last) models.push({ id: FIXED, name: "Maia 1", min: first, max: last, step: 100, fixed });
  return models;
}

export const modelOf = (models: Model[], engine: string | undefined) => models.find((m) => m.id === engine || m.fixed?.some((e) => e.id === engine));

/** The engine that plays a rating as closely as the model can, and the rating it really has. */
export function atStrength(model: Model, elo: number): { engine: string; elo: number } {
  const wanted = Math.min(model.max, Math.max(model.min, elo));
  if (!model.fixed) return { engine: model.id, elo: wanted };
  const nearest = model.fixed.reduce((a, b) => (Math.abs((b.rating ?? 0) - wanted) < Math.abs((a.rating ?? 0) - wanted) ? b : a));
  return { engine: nearest.id, elo: nearest.rating ?? wanted };
}

/** "Maia 3 (1850)": the size of the network only matters where it is chosen. */
export function nameWith(engine: EngineInfo, elo: number | undefined): string {
  return engine.elo ? `${engine.name.replace(/\s\d+M$/, "")} (${elo ?? DEFAULT_ELO})` : engine.name;
}

/** Windows and settings from the time when Maia ended at 1900 move on to the network without that limit. */
export function modernise<T>(saved: T): T {
  return JSON.parse(JSON.stringify(saved).replace(/"engine":"maia-(1[1-9]00)"/g, '"engine":"maia3-79m","elo":$1')) as T;
}
