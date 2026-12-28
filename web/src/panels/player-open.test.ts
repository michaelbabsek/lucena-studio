import { type DockviewApi, createDockview } from "dockview-react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { type Who, encode, people } from "@/lib/people";
import { openPanel, setDock } from "@/workspace/dock";
import { readFilter, savePlayerFilter } from "./player-filter-store";
import { openPlayer, openPlayerPosition } from "./player-open";
import type { PanelParams } from "./types";

const anna: Who = [{ source: "broadcasts", name: "Berg, Anna" }];
const max: Who = [{ source: "mine", name: "Roe, Max" }];

let dock: DockviewApi;
const params = (p: { params?: object }) => p.params as PanelParams;
/** One group of windows after the other; the first window of each is in front. */
function layout(...groups: PanelParams[][]) {
  dock = createDockview(document.body.appendChild(document.createElement("div")), { createComponent: () => ({ element: document.createElement("div"), init() {} }) });
  dock.layout(1200, 800);
  groups.forEach((windows, g) =>
    windows.forEach((p, i) =>
      dock.addPanel({ id: `${g}${i}`, component: "panel", params: p, inactive: i > 0, ...(i ? { position: { referencePanel: `${g}0`, direction: "within" } } : g ? { position: { referencePanel: "00", direction: "right" } } : {}) }),
    ),
  );
  setDock(dock);
}
/** The groups as lists of their windows, with a star at the one in front. */
const shape = () =>
  dock.groups.map((group) =>
    group.panels.map((p) => {
      const { kind, options } = params(p);
      const who = options?.who ? ` ${(JSON.parse(String(options.who)) as Who)[0]?.name.split(",")[0]}` : "";
      return `${kind}${who}${group.activePanel === p ? "*" : ""}`;
    }),
  );
const active = () => params(dock.activePanel!);
const find = (kind: string, who: Who) => dock.panels.find((p) => params(p).kind === kind && params(p).options?.who === encode(who))!;

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(api, "setting").mockResolvedValue(null);
  vi.spyOn(api, "saveSetting").mockResolvedValue(new Response());
  people.set({ list: [], loaded: true });
});
afterEach(() => {
  setDock(null);
  dock.dispose();
});

it("opens the table beside the notation and the moves below, and never over the board", () => {
  layout([{ kind: "board", board: 1 }], [{ kind: "notation", board: 1 }], [{ kind: "explorer", board: 1 }, { kind: "games" }]);
  openPlayer(anna);
  expect(shape().sort()).toEqual([["board*"], ["explorer", "games", "players Berg*"], ["notation", "games Berg*"]].sort());
  expect(active()).toEqual({ kind: "games", options: { who: encode(anna) } });
});

it("brings the same player forward and gives another one windows beside them", () => {
  layout([{ kind: "board", board: 1 }], [{ kind: "notation", board: 1 }], [{ kind: "explorer", board: 1 }]);
  openPlayer(anna);
  openPlayer(max);
  openPlayer(anna);
  expect(shape().sort()).toEqual([["board*"], ["explorer", "players Berg*", "players Roe"], ["notation", "games Berg*", "games Roe"]].sort());
  expect(active().options?.who).toBe(encode(anna));
});

it("opens what was closed again, with the filter of the other window", () => {
  layout([{ kind: "board", board: 1 }], [{ kind: "notation", board: 1 }], [{ kind: "explorer", board: 1 }]);
  openPlayer(anna);
  openPlayer(max);
  savePlayerFilter(anna, { eco: "B90", color: "white" });
  expect(readFilter(params(find("games", max)).options)).toEqual({});
  find("games", anna).api.close();
  openPlayer(anna, { side: "black" });
  for (const kind of ["games", "players"]) expect(readFilter(params(find(kind, anna)).options)).toEqual({ eco: "B90", color: "black" });
  openPlayerPosition(anna, 1);
  expect(active()).toMatchObject({ kind: "games", options: { who: encode(anna), position: 1 } });
});

it("finds a place in every layout", () => {
  layout([{ kind: "board", board: 1 }]);
  openPlayer(anna);
  expect(shape()).toHaveLength(3);
  setDock(null);
  layout([{ kind: "training" }], [{ kind: "players" }]);
  openPlayer(anna);
  expect(shape().sort()).toEqual([["players Berg*"], ["players", "games Berg*"], ["training*"]].sort());
});

it("uses the window that an older version has saved", () => {
  layout([{ kind: "board", board: 1 }], [{ kind: "notation", board: 1 }, { kind: "players", source: "broadcasts", options: { player: "Berg, Anna", tab: "compare", speeds: "blitz" } }]);
  openPlayer(anna);
  expect(dock.panels.filter((p) => params(p).kind === "players")).toHaveLength(1);
  expect(params(find("players", anna)).options).toEqual({ who: encode(anna), filter: '{"speeds":["blitz"]}' });
  expect(readFilter(params(find("games", anna)).options)).toEqual({ speeds: ["blitz"] });
});

it("is not taken for the table of the file explorer or for the search", () => {
  layout([{ kind: "board", board: 1 }], [{ kind: "notation", board: 1 }], [{ kind: "explorer", board: 1 }]);
  openPlayer(anna);
  openPanel("games");
  expect(active()).toEqual({ kind: "games" });
  openPanel("players");
  expect(active()).toEqual({ kind: "players" });
  openPanel("games");
  expect(dock.panels.filter((p) => params(p).kind === "games")).toHaveLength(2);
});
