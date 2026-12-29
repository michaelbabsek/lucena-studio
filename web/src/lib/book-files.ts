// Repertoires as files: one PGN each, which says whose colour it is. Several travel in one ZIP archive.
import { type Side, countMoves, readBook } from "./book";
import { type MoveNode, type Tree, header, toPgn } from "./game";

/** Lichess names the colour of a study chapter with the same header. */
const SIDE = "Orientation";

export const bookPgn = ({ name, side, tree }: { name: string; side: Side; tree: Tree }) => toPgn({ ...tree, headers: { Event: name, Result: "*", [SIDE]: side } });

/** Different names for the files of an archive. The names of repertoires stay readable, as far as every system can store them. */
export function fileNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const plain = name.replace(/[\\/:*?"<>|\p{Cc}]+/gu, "-").replace(/^[ .]+|[ .]+$/g, "") || "repertoire";
    let next = plain;
    for (let n = 2; used.has(next.toLowerCase()); n++) next = `${plain} (${n})`;
    used.add(next.toLowerCase());
    return `${next}.pgn`;
  });
}

const WORDS: Record<Side, RegExp> = { white: /(?<!\p{L})(white|wei(ß|ss))(?!\p{L})/iu, black: /(?<!\p{L})(black|schwarz)(?!\p{L})/iu };

/** Whose repertoire it probably is: one's own side mostly has one move in a position, the other one several. */
export function guessSide(name: string, moves: readonly MoveNode[]): Side {
  const [white, black] = [WORDS.white.test(name), WORDS.black.test(name)];
  if (white !== black) return white ? "white" : "black";
  const choices = { white: 0, black: 0 };
  const walk = (list: readonly MoveNode[], side: Side) => {
    choices[side] += Math.max(0, list.length - 1);
    for (const node of list) walk(node.children, side === "white" ? "black" : "white");
  };
  walk(moves, "white");
  return choices.black < choices.white ? "black" : "white";
}

export interface BookFile {
  name: string;
  side: Side;
  tree: Tree;
  moves: number;
  skipped: number;
  unread: number;
}

/** Reads a file as one repertoire. Its own name and colour count, if it has them. */
export function readBookFile(file: string, pgn: string): BookFile {
  const { tree, skipped, unread, first } = readBook(pgn);
  const stated = first && header(first, SIDE).toLowerCase();
  const known = stated === "white" || stated === "black" ? stated : undefined;
  // Chapters of a study have the colour as well, but each one a name of its own.
  const own = known && first && Object.keys(first.headers).every((h) => ["Event", "Site", "Date", "Round", "White", "Black", "Result", SIDE].includes(h)) && !header(first, "White");
  const name = ((own && header(first, "Event")) || file.replace(/\.(pgn|zip|gz)$/i, "")).trim().slice(0, 80);
  return { name, side: known ?? guessSide(name, tree.children), tree, moves: countMoves(tree.children), skipped, unread };
}
