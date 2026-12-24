// The layouts a new installation starts with. Sizes are shares of the workspace.
import type { DockviewApi } from "dockview-react";
import type { Key } from "@/lib/i18n";
import { DEFAULT_ELO } from "@/lib/strength";
import type { PanelParams } from "@/panels/types";
import { newId } from "./dock";

export type TemplateId = "analyse" | "prepare" | "three" | "train" | "practise";
type Direction = "within" | "right" | "below" | "left" | "above";

function builder(api: DockviewApi) {
  const { width, height } = api;
  return (params: PanelParams, at?: { to: string; side: Direction; w?: number; h?: number; quiet?: boolean }) => {
    const id = newId(params.kind);
    api.addPanel({
      id,
      component: "panel",
      params,
      ...(at && { position: { referencePanel: at.to, direction: at.side } }),
      ...(at?.w && { initialWidth: Math.round(width * at.w) }),
      ...(at?.h && { initialHeight: Math.round(height * at.h) }),
      ...(at?.quiet && { inactive: true }),
    });
    return id;
  };
}

const stockfish = (board: number, lines = 3): PanelParams => ({ kind: "engine", board, engine: "stockfish", lines, threads: 2, depth: 24, running: true });

export const templates: Record<TemplateId, { name: Key; build: (api: DockviewApi) => void }> = {
  // Everything at a glance: the board, its moves, two engines and what others played here.
  analyse: {
    name: "workspace.analyse",
    build(api) {
      const add = builder(api);
      const board = add({ kind: "board", board: 1 });
      const notation = add({ kind: "notation", board: 1 }, { to: board, side: "right", w: 0.56 });
      add({ kind: "report", board: 1 }, { to: notation, side: "within", quiet: true });
      const engine = add(stockfish(1), { to: notation, side: "right", w: 0.28 });
      const maia = add({ kind: "engine", board: 1, engine: "maia3-79m", elo: DEFAULT_ELO, running: true }, { to: notation, side: "below", h: 0.5 });
      add({ kind: "levels", board: 1 }, { to: maia, side: "within", quiet: true });
      const explorer = add({ kind: "explorer", board: 1, source: "broadcasts" }, { to: engine, side: "below", h: 0.5 });
      add({ kind: "games" }, { to: explorer, side: "within", quiet: true });
    },
  },
  prepare: {
    name: "workspace.prepare",
    build(api) {
      const add = builder(api);
      const board = add({ kind: "board", board: 2 });
      const explorer = add({ kind: "explorer", board: 2, source: "broadcasts" }, { to: board, side: "right", w: 0.6 });
      const atlas = add({ kind: "atlas", board: 2, source: "broadcasts" }, { to: explorer, side: "below", h: 0.5 });
      add({ kind: "repertoire" }, { to: atlas, side: "within", quiet: true });
      const notation = add({ kind: "notation", board: 2 }, { to: board, side: "below", h: 0.32 });
      add(stockfish(2), { to: notation, side: "within", quiet: true });
    },
  },
  three: {
    name: "workspace.three",
    build(api) {
      const add = builder(api);
      const one = add({ kind: "board", board: 1 });
      // A new window takes its space from the last column, so the columns come from left to right.
      const two = add({ kind: "board", board: 2 }, { to: one, side: "right", w: 0.667 });
      const three = add({ kind: "board", board: 3 }, { to: two, side: "right", w: 0.333 });
      for (const [board, id] of [[1, one], [2, two], [3, three]] as const) {
        const engine = add(stockfish(board), { to: id, side: "below", h: 0.5 });
        add({ kind: "notation", board }, { to: engine, side: "within", quiet: true });
        add({ kind: "explorer", board, source: "broadcasts" }, { to: engine, side: "below", h: 0.24 });
      }
    },
  },
  train: {
    name: "workspace.train",
    build(api) {
      const add = builder(api);
      const training = add({ kind: "training" });
      const players = add({ kind: "players" }, { to: training, side: "right", w: 0.45 });
      add({ kind: "repertoire" }, { to: players, side: "below", h: 0.5 });
    },
  },
  practise: {
    name: "workspace.practise",
    build(api) {
      const add = builder(api);
      const board = add({ kind: "board", board: 4 });
      const play = add({ kind: "play", board: 4 }, { to: board, side: "right", w: 0.42 });
      add({ kind: "notation", board: 4 }, { to: play, side: "below", h: 0.4 });
    },
  },
};
