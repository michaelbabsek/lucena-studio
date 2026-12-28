// What the window with the moves of a player works out from positions. Everything here is pure.
import { positionKey } from "@/lib/book";
import { type Path, START_FEN, type Tree, emptyTree, isLegalFen, mainlineEnd, nodesAlong, play } from "@/lib/game";
import type { Side } from "./player-api";

export const turnOf = (fen: string): Side => (fen.split(" ")[1] === "b" ? "black" : "white");
export const otherSide = (side: Side): Side => (side === "white" ? "black" : "white");

/** "9." or "9…" */
export function numberOf(fen: string): string {
  return `${fen.split(" ")[5] ?? 1}${turnOf(fen) === "white" ? "." : "…"}`;
}

/** Movetext of a line from the start position, as PGN. */
export const movetext = (sans: string[]) => sans.map((san, i) => (i % 2 ? san : `${i / 2 + 1}. ${san}`)).join(" ");

/** Days since 1970; unknown months and days count as the first. */
function dayNumber(iso: string): number {
  const [y = 1970, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1) / 86_400_000;
}

/** "3 months ago"; only the year if nothing else is known, "" without a date. */
export function ago(iso: string, language: string, today = new Date()): string {
  const [year, month] = iso.split("-").map(Number);
  if (!year) return "";
  if (!month) return String(year);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 86_400_000;
  const days = Math.max(0, Math.round(now - dayNumber(iso)));
  const words = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
  if (days < 14) return words.format(-days, "day");
  if (days < 60) return words.format(-Math.round(days / 7), "week");
  const months = Math.round(days / 30.44);
  return months < 24 ? words.format(-months, "month") : words.format(-Math.floor(days / 365.25), "year");
}

export interface Place {
  tree: Tree;
  path: Path;
}

/** Windows save plain values only: the held position is kept as text, with the moves that lead to it. */
export const writeHeld = ({ tree, path }: Place) => JSON.stringify([tree.start, ...nodesAlong(tree, path).map((n) => n.uci)]);
export function readHeld(value: unknown): Place | undefined {
  if (typeof value !== "string" || !value) return undefined;
  try {
    const [start, ...moves] = JSON.parse(value) as string[];
    if (typeof start !== "string" || !isLegalFen(start)) return undefined;
    let place: Place = { tree: emptyTree(start), path: [] };
    for (const uci of moves) {
      const next = play(place.tree, place.path, uci);
      if (!next) break;
      place = next;
    }
    return place;
  } catch {
    return undefined;
  }
}

/** Where the main line of a game has this position: another move order may have led there. */
export function pathTo(tree: Tree, fen: string): Path {
  const wanted = positionKey(fen);
  if (positionKey(tree.start) === wanted) return [];
  const all = mainlineEnd(tree, []);
  const at = nodesAlong(tree, all).findIndex((n) => positionKey(n.fen) === wanted);
  return at < 0 ? [] : all.slice(0, at + 1);
}

export const isStart = (fen: string) => positionKey(fen) === positionKey(START_FEN);
