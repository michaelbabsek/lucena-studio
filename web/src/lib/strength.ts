// Networks that imitate people of a certain rating: which there are, and how their strength is chosen.
import type { EngineInfo } from "./api";

export const DEFAULT_ELO = 1500;
const STEP = 50;

export interface Model {
  id: string;
  name: string;
  min: number;
  max: number;
  step: number;
}

/** In the order of the engine list, which begins with the best one. */
export function humanModels(engines: EngineInfo[]): Model[] {
  return engines.flatMap((e) => (e.kind === "policy" && e.elo ? [{ id: e.id, name: e.name, min: e.elo[0], max: e.elo[1], step: STEP }] : []));
}

export const modelOf = (models: Model[], engine: string | undefined) => models.find((m) => m.id === engine);

/** The nearest rating the model can play. */
export const atStrength = (model: Model, elo: number) => ({ engine: model.id, elo: Math.min(model.max, Math.max(model.min, elo)) });

/** "Maia 3 (1850)": the size of the network only matters where it is chosen. */
export function nameWith(engine: EngineInfo, elo: number | undefined): string {
  return engine.elo ? `${engine.name.replace(/\s\d+M$/, "")} (${elo ?? DEFAULT_ELO})` : engine.name;
}

/** Windows, settings and games that still name a network of Maia 1 (1100 to 1900) go on with Maia 3 at the same strength. */
export function modernise<T>(saved: T): T {
  const text = JSON.stringify(saved) as string | undefined;
  if (!text?.includes('"maia-1')) return saved;
  const renamed = text.replace(/"(engine|human|network)":"maia-1"/g, '"$1":"maia3-79m"').replace(/"human":"maia-1[1-9]00"/g, '"human":"maia3-79m"');
  return JSON.parse(renamed.replace(/"engine":"maia-(1[1-9]00)"/g, '"engine":"maia3-79m","elo":$1')) as T;
}
