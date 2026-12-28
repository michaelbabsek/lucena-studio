// Opens the two windows of a player from anywhere: the table of the games, and the moves that follow the board.
import type { IDockviewPanel } from "dockview-react";
import { type Who, allNames, encode, loadPeople, remember, samePerson } from "@/lib/people";
import { getDock, inWorkspace, leaveTable, newId } from "@/workspace/dock";
import type { Side } from "./player-api";
import { readFilter, savePlayerFilter } from "./player-filter-store";
import { type Options, migrate, whoOf } from "./player-logic";
import type { PanelKind, PanelParams } from "./types";

type Place = (p: PanelParams) => boolean;
const ofKind = (kind: PanelKind): Place => (p) => p.kind === kind;
const ofPlayer = (kind: PanelKind): Place => (p) => p.kind === kind && !!whoOf(p);

/** Beside what a new window becomes a tab, the best place first. */
const PLACES = {
  games: [ofPlayer("games"), ofKind("notation"), (p) => p.kind === "players" && !whoOf(p), ofKind("book"), ofKind("explorer"), ofKind("games"), () => true],
  players: [ofPlayer("players"), ofKind("explorer"), ofKind("games")],
} satisfies Partial<Record<PanelKind, Place[]>>;
type Kind = keyof typeof PLACES;

const paramsOf = (panel: IDockviewPanel) => panel.params as unknown as PanelParams;
const optionsOf = (panel: IDockviewPanel) => (paramsOf(panel).kind === "players" ? migrate(paramsOf(panel)) : (paramsOf(panel).options ?? {}));
const windowsOf = (who: Who) => (getDock()?.panels ?? []).filter((p) => samePerson(whoOf(paramsOf(p)) ?? [], who));
const windowOf = (kind: Kind, who: Who) => windowsOf(who).find((p) => paramsOf(p).kind === kind);

/** Never over a board or the game against an engine, and not in the group of `apart`. */
function neighbour(kind: Kind, apart?: IDockviewPanel): IDockviewPanel | undefined {
  const free = (getDock()?.panels ?? []).filter((p) => p.group !== apart?.group && !p.group.panels.some((x) => ["board", "play"].includes(paramsOf(x).kind)));
  for (const fits of PLACES[kind]) {
    const found = free.findLast((p) => fits(paramsOf(p)));
    if (found) return found;
  }
  return undefined;
}

/** Changes the window of this person, or opens one with the filter that the other one has. */
function show(kind: Kind, who: Who, change: Options = {}): IDockviewPanel | undefined {
  const dock = getDock();
  if (!dock) return undefined;
  const known = windowOf(kind, who);
  if (known) {
    const params = paramsOf(known);
    const options = { ...optionsOf(known), who: encode(who), ...change };
    known.api.updateParameters({ ...params, options });
    known.api.setActive();
    return known;
  }
  const [other] = windowsOf(who);
  const filter = other && JSON.stringify(readFilter(optionsOf(other)));
  const options = { who: encode(who), ...(filter && filter !== "{}" && { filter }), ...change };
  const beside = neighbour(kind, other);
  // Without a place of its own it shares the one of the other window, or that of the board.
  const split = other ?? dock.activePanel;
  const direction = split?.api.location.type !== "grid" ? "within" : other ? (kind === "games" ? "above" : "below") : "right";
  return dock.addPanel({
    id: newId(kind),
    component: "panel",
    params: { kind, options } satisfies PanelParams,
    ...(beside ? { position: { referencePanel: beside, direction: "within" } } : split && { position: { referencePanel: split, direction } }),
  });
}

/**
 * Shows a player: the table of the games in front, and the moves in another place, so that both are in sight beside the
 * board. The windows of the same player come forward again; everybody else gets windows of their own.
 */
export function openPlayer(who: Who, { side }: { side?: Side } = {}) {
  void loadPeople().then(
    () => void remember(who).catch(() => undefined),
    () => undefined,
  );
  inWorkspace(() => {
    leaveTable();
    const all = allNames(who);
    const table = show("games", all);
    const moves = show("players", all, side && { side });
    const filter = moves && readFilter(optionsOf(moves));
    if (side && filter?.color) savePlayerFilter(all, { ...filter, color: side });
    table?.api.setActive();
  });
}

/** Brings the moves of a player whose games are open into sight. */
export const openPlayerMoves = (who: Who) => inWorkspace(() => void show("players", allNames(who)));
/** The table of a player with the games that reach the position on this board. */
export const openPlayerPosition = (who: Who, board: number) => inWorkspace(() => void show("games", allNames(who), { position: board }));
