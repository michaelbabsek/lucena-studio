// The layouts a new installation starts with. Sizes are shares of the workspace.
import type { DockviewApi } from "dockview-react";
import type { Key } from "@/lib/i18n";
import { boardOf } from "@/lib/state";
import { DEFAULT_ELO } from "@/lib/strength";
import type { PanelParams } from "@/panels/types";
import { newId } from "./dock";

export type TemplateId = "analyse" | "openings" | "train" | "practise";
type Direction = "within" | "right" | "below" | "left" | "above";

function builder(api: DockviewApi) {
  const { width, height } = api;
  /** Without `to` the window goes to the edge of the whole workspace. */
  return (params: PanelParams, at?: { to?: string; side: Direction; w?: number; h?: number; quiet?: boolean }) => {
    const id = newId(params.kind);
    api.addPanel({
      id,
      component: "panel",
      params,
      ...(at && { position: at.to ? { referencePanel: at.to, direction: at.side } : { direction: at.side } }),
      ...(at?.w && { initialWidth: Math.round(width * at.w) }),
      ...(at?.h && { initialHeight: Math.round(height * at.h) }),
      ...(at?.quiet && { inactive: true }),
    });
    return id;
  };
}

const engine = (board: number, name: string): PanelParams => ({ kind: "engine", board, engine: name, lines: 3, threads: 2, depth: 24, running: true });

interface Template {
  name: Key;
  /** The board it starts with, unless it is given one. */
  board?: number;
  build: (api: DockviewApi, board: number) => void;
}

/** One layout for each thing people do; whoever only analyses needs no other than the first. */
export const templates: Record<TemplateId, Template> = {
  // Everything in sight and nothing twice: the board, and beside it the moves, one's own games, two engines and pitfalls.
  analyse: {
    name: "workspace.analyse",
    board: 1,
    build(api, number) {
      const add = builder(api);
      const board = add({ kind: "board", board: number });
      const notation = add({ kind: "notation", board: number }, { to: board, side: "right", w: 0.54 });
      add({ kind: "report", board: number }, { to: notation, side: "within", quiet: true });
      add({ kind: "book", board: number }, { to: notation, side: "within", quiet: true });
      // The board is as wide as its column, so there is room below it.
      const pitfalls = add({ kind: "pitfalls", board: number }, { to: board, side: "below", h: 0.29 });
      add({ kind: "games" }, { to: pitfalls, side: "within", quiet: true });
      const stockfish = add(engine(number, "stockfish"), { to: notation, side: "below", h: 0.45 });
      add(engine(number, "lc0"), { to: stockfish, side: "right", w: 0.27 });
      // Without a source it shows the user's games as soon as there are some.
      add({ kind: "explorer", board: number }, { to: notation, side: "right", w: 0.27 });
    },
  },
  // Work on a repertoire: what is in it, what masters play, what people of a certain strength play and where they go wrong.
  openings: {
    name: "workspace.prepare",
    board: 1,
    build(api, number) {
      const add = builder(api);
      const board = add({ kind: "board", board: number });
      const book = add({ kind: "book", board: number }, { to: board, side: "right", w: 0.54 });
      add({ kind: "notation", board: number }, { to: book, side: "within", quiet: true });
      add({ kind: "pitfalls", board: number, options: { scope: "book" } }, { to: board, side: "below", h: 0.29 });
      const maia = add({ kind: "engine", board: number, engine: "maia3-79m", elo: DEFAULT_ELO, running: true }, { to: book, side: "below", h: 0.4 });
      add({ kind: "levels", board: number }, { to: maia, side: "within", quiet: true });
      const explorer = add({ kind: "explorer", board: number, source: "broadcasts" }, { to: book, side: "right", w: 0.28 });
      add({ kind: "atlas", board: number }, { to: explorer, side: "within", quiet: true });
    },
  },
  train: {
    name: "workspace.train",
    build(api) {
      builder(api)({ kind: "training" });
    },
  },
  // The report waits behind the notation until the game is over.
  practise: {
    name: "workspace.practise",
    board: 4,
    build(api, number) {
      const add = builder(api);
      const board = add({ kind: "board", board: number });
      const play = add({ kind: "play", board: number }, { to: board, side: "right", w: 0.42 });
      const notation = add({ kind: "notation", board: number }, { to: play, side: "below", h: 0.4 });
      add({ kind: "report", board: number }, { to: notation, side: "within", quiet: true });
    },
  },
};

/** `keep` are boards that are open already. The first one is used, and others with unsaved moves come along as tabs. */
export function buildTemplate(api: DockviewApi, id: TemplateId, keep: readonly number[] = []) {
  const { build, board } = templates[id];
  const main = board === undefined ? undefined : (keep[0] ?? board);
  build(api, main ?? 1);
  for (const number of keep) {
    if (number === main || !boardOf(number).dirty) continue;
    const shown = api.panels.find((p) => (p.params as PanelParams | undefined)?.kind === "board");
    builder(api)({ kind: "board", board: number }, shown ? { to: shown.id, side: "within", quiet: true } : { side: "right", w: 0.5 });
  }
}
