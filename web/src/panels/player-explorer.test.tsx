import { act, cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { DockviewApi } from "dockview-react";
import { useEffect, useReducer } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { START_FEN, emptyTree, fenAt, nodesAlong, parseGame } from "@/lib/game";
import { encode } from "@/lib/people";
import { boardOf, boards, state } from "@/lib/state";
import { countBoards, setDock } from "@/workspace/dock";
import { openAt, openPlayerGame } from "./player-board";
import type { PlayerGame, Side } from "./player-api";
import PlayersPanel from "./players";
import type { PanelParams } from "./types";

// A busy machine takes longer than the usual second.
configure({ asyncUtilTimeout: 4000 });

type Panel = { id: string; params: PanelParams; api: object; group: object };
let panels: Panel[] = [];

/** Just enough of the docking area: all boards are tabs of one place. */
function layout(...kinds: PanelParams[]) {
  const group = { activePanel: undefined as Panel | undefined, panels: [] as Panel[] };
  const add = ({ id, params }: { id: string; params: PanelParams }) => {
    const panel: Panel = { id, params, group, api: { location: { type: "grid" }, setActive: () => (group.activePanel = panel), updateParameters: (p: PanelParams) => (panel.params = p) } };
    panels.push(panel);
    if (params.kind === "board") group.panels.push(panel);
    group.activePanel = panel;
    return panel;
  };
  panels = [];
  setDock({ panels, addPanel: add, hasMaximizedGroup: () => false } as unknown as DockviewApi);
  kinds.forEach((params, i) => add({ id: String(i), params }));
  countBoards();
}
const shown = () => panels.filter((p) => p.params.kind === "board").map((p) => p.params.board);
const line = (board: number) => nodesAlong(boardOf(board).tree, boardOf(board).path).map((n) => n.san).join(" ");

const tally = (win: number, draw: number, loss: number) => ({ games: win + draw + loss, win, draw, loss });
const game: PlayerGame = { source: "broadcasts", id: 7, white: false, opponent: "Lind, Eva", opponentElo: 2410, outcome: "win", date: "2024-05-01", event: "Open", opening: "Italian Game" };
/** Games per side and position; everything else was never reached. */
let known: (side: Side, fen: string) => object | undefined = () => undefined;
let asked: string[] = [];

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  state.set({ boards: { 1: { tree: emptyTree(), path: [], flipped: false, dirty: false } }, active: 1, hints: {}, revision: state.get().revision + 1 });
  asked = [];
  known = (side, fen) => (side === "white" && fen === START_FEN ? { total: tally(6, 2, 2), moves: [{ san: "e4", uci: "e2e4", tally: tally(5, 2, 1), last: "2024-05-01" }, { san: "c4", uci: "c2c4", tally: tally(1, 0, 1), last: "2020-05-01" }], games: [] } : undefined);
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
    if (url.pathname === "/api/people/explorer") {
      const [side, fen] = [url.searchParams.get("side") as Side, url.searchParams.get("fen") ?? ""];
      asked.push(`${side} ${fen}`);
      return json(known(side, fen) ?? { total: tally(0, 0, 0), moves: [], games: [] });
    }
    if (/\/7\/pgn$|pgn/.test(url.pathname)) return new Response('[White "Lind, Eva"]\n[Black "Berg, Anna"]\n[Result "0-1"]\n\n1. Nf3 Nc6 2. e4 e5 3. Bc4 Bc5 0-1');
    return json(url.pathname === "/api/books" ? [] : null);
  }));
  layout(player(), { kind: "board", board: 1 });
});
afterEach(() => {
  cleanup();
  setDock(null);
});

it("uses an empty board and the board of an earlier line again", () => {
  openAt(["e4", "c5"], "black");
  expect([line(1), boardOf(1).flipped, boardOf(1).dirty]).toEqual(["e4 c5", true, false]);
  openAt(["d4", "d5", "c4"], "white");
  expect(shown()).toEqual([1]);
  expect([line(1), boardOf(1).flipped]).toEqual(["d4 d5 c4", false]);
});

it("leaves games and own moves on their boards", () => {
  boards.load(1, parseGame('[White "A"]\n[Black "B"]\n\n1. e4 e5 2. Nf3'), { stored: 3 });
  for (const san of ["d4", "c4", "Nf3"]) openAt([san], "white");
  expect(shown()).toHaveLength(2);
  const second = shown()[1]!;
  expect([boardOf(1).stored, line(second), state.get().active]).toEqual([3, "Nf3", second]);
  // A move of the user makes the board the user's.
  boards.play(second, "g8f6");
  openAt(["e4"], "white");
  expect(shown()).toHaveLength(3);
  expect(line(second)).toBe("Nf3 Nf6");
});

it("never takes the board of a game against an engine, and brings one if there is none", () => {
  layout({ kind: "players" }, { kind: "board", board: 1 }, { kind: "play", board: 1 });
  openAt(["e4"], "white");
  expect(line(1)).toBe("");
  expect(line(state.get().active)).toBe("e4");
  layout({ kind: "players" });
  openAt(["d4"], "white");
  expect(shown()).toHaveLength(1);
  expect(line(state.get().active)).toBe("d4");
});

it("opens games beside the line, at the position and from the player's side", async () => {
  openAt(["e4", "e5", "Nf3", "Nc6"], "black");
  const fen = fenAt(boardOf(1).tree, boardOf(1).path);
  await openPlayerGame(game, { fen });
  await openPlayerGame(game, { fen });
  expect(shown()).toHaveLength(2);
  const { active } = state.get();
  expect(line(active)).toBe("Nf3 Nc6 e4 e5");
  expect(boardOf(active).flipped).toBe(true);
  expect(line(1)).toBe("e4 e5 Nf3 Nc6");
});

const WHO = encode([{ source: "broadcasts", name: "Berg, Anna" }]);
/** The window as the docking area shows it: changes of its options come back as new ones. */
function View() {
  const [, render] = useReducer((n: number) => n + 1, 0);
  const panel = panels[0]!;
  const update = (change: Partial<PanelParams>) => {
    panel.params = { ...panel.params, ...change };
    render();
  };
  useEffect(() => {
    panel.api = { ...panel.api, updateParameters: update };
  }, []);
  return <PlayersPanel id={panel.id} params={panel.params} update={update} />;
}
const player = (options: PanelParams["options"] = {}): PanelParams => ({ kind: "players", options: { who: WHO, ...options } });
const row = (san: string) => screen.findByRole("button", { name: `1.${san}` });

it("shows whose move it is, points and plays, and leads back from an unknown position", async () => {
  render(<View />);
  await row("e4");
  expect(screen.getByTitle("Berg to move: what Berg played here").textContent).toBe("Berg");
  expect(screen.getByRole("img", { name: "5 won, 2 drawn, 1 lost" }).textContent).toBe("5 / 2 / 1");
  fireEvent.mouseEnter((await row("e4")).closest("tr")!);
  expect(state.get().hints[1]?.["0"]?.uci).toBe("e2e4");
  fireEvent.click(await row("e4"));
  expect([line(1), boardOf(1).dirty]).toEqual(["e4", false]);
  await screen.findByText("No games.");
  expect(screen.getByText("Opponent")).toBeTruthy();
  // The other one is the arrow in the toolbar.
  await waitFor(() => expect(screen.getAllByRole("button", { name: "To the start" })).toHaveLength(2));
  fireEvent.click(screen.getAllByRole("button", { name: "To the start" })[1]!);
  expect(line(1)).toBe("");
  await row("e4");
});

it("follows the board, unless the position is held", async () => {
  render(<View />);
  await row("e4");
  fireEvent.click(screen.getByRole("button", { name: "Hold position" }));
  act(() => void boards.play(1, "d2d4"));
  expect(await row("e4")).toBeTruthy();
  fireEvent.click(await row("e4"));
  expect(line(1)).toBe("d4");
  await screen.findByText("No games.");
  expect(screen.getByRole("group", { name: "Moves so far" }).textContent).toBe("1.e4");
  asked = [];
  fireEvent.click(screen.getByRole("button", { name: "Hold position" }));
  await waitFor(() => expect(asked).toContain(`white ${fenAt(boardOf(1).tree, boardOf(1).path)}`));
  expect(screen.queryByRole("group", { name: "Moves so far" })).toBeNull();
});

it("does not ask for the positions passed on the way", async () => {
  openAt(["e4", "e5", "Nf3", "Nc6", "Bb5"], "white");
  boards.go(1, []);
  render(<View />);
  await row("e4");
  asked = [];
  for (let i = 0; i < 3; i++) act(() => boards.step(1, "next"));
  const fen = fenAt(boardOf(1).tree, boardOf(1).path);
  await waitFor(() => expect(asked).toContain(`white ${fen}`));
  expect(asked.slice(0, 2)).toEqual([`white ${fen}`, `black ${fen}`]);
});

it("offers the other colour, and turns the line with it", async () => {
  openAt(["e4"], "white");
  known = (side) => (side === "black" ? { total: tally(3, 0, 0), moves: [{ san: "c5", uci: "c7c5", tally: tally(3, 0, 0), last: "2024-05-01" }], games: [] } : undefined);
  render(<View />);
  fireEvent.click(await screen.findByRole("button", { name: "Black: 3 games" }));
  await screen.findByRole("button", { name: "1…c5" });
  expect(boardOf(1).flipped).toBe(true);
});

it("takes the colour from the filter of the player, and changes it there", async () => {
  layout(player({ side: "white", filter: '{"color":"black","eco":"B"}' }), { kind: "board", board: 1 });
  render(<View />);
  await waitFor(() => expect(asked[0]).toMatch(/^black/));
  expect(screen.getByRole("button", { name: "Black" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "White" }));
  expect(panels[0]!.params.options).toMatchObject({ side: "white", filter: '{"color":"white","eco":"B"}' });
  await row("e4");
});

it("offers a board if there is none", () => {
  layout(player());
  render(<View />);
  fireEvent.click(screen.getByRole("button", { name: "Show board" }));
  expect(shown()).toHaveLength(1);
});
