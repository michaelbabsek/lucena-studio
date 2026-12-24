// Turns the game tree into the paragraphs of a notation: main line, indented variations, comments.
import { type MoveNode, NAGS, type Path, type Tree } from "@/lib/game";
import { moveNumber } from "./board-info";

export const POSITION_NAGS: Record<number, string> = { 10: "=", 13: "∞", 14: "⩲", 15: "⩱", 16: "±", 17: "∓", 18: "+−", 19: "−+" };
const SYMBOLS: Record<number, string> = { ...NAGS, ...POSITION_NAGS, 7: "□", 22: "⨀", 23: "⨀", 32: "⟳", 33: "⟳", 36: "↑", 37: "↑", 40: "→", 41: "→", 132: "⇆", 133: "⇆", 138: "⊕", 139: "⊕", 140: "∆", 146: "N" };

export const symbols = (nags: number[]) => {
  const known = nags.map((n) => SYMBOLS[n]).filter((s) => s !== undefined);
  // Judgements of the move belong to it directly, those of the position stand apart.
  return { move: known.filter((s) => /^[!?□]+$/.test(s)).join(""), position: known.filter((s) => !/^[!?□]+$/.test(s)).join(" ") };
};

export interface Move {
  key: string;
  /** Number to print, empty where it is clear. */
  number: string;
  node: MoveNode;
}

export interface Paragraph {
  key: string;
  depth: number;
  moves: Move[];
}

const LONGEST = 40;

/** A new paragraph starts after every variation and, so that long games stay quick to draw, after 40 moves. */
export function paragraphs(tree: Tree): Paragraph[] {
  const out: Paragraph[] = [];
  const line = (start: MoveNode, prefix: number[], depth: number, tail: MoveNode[]) => {
    let paragraph: Paragraph | null = null;
    let forced = true;
    let node: MoveNode | undefined = start;
    let siblings = tail;
    const path = [...prefix];
    while (node) {
      if (!paragraph || paragraph.moves.length >= LONGEST) {
        paragraph = { key: path.join("."), depth, moves: [] };
        out.push(paragraph);
      }
      const number = moveNumber(node);
      paragraph.moves.push({ key: path.join("."), number: forced || node.before || number.endsWith(".") ? number : "", node });
      forced = !!node.comment;
      if (siblings.length) {
        const parent = path.slice(0, -1);
        siblings.forEach((s, i) => line(s, [...parent, i + 1], depth + 1, []));
        paragraph = null;
        forced = true;
      }
      siblings = node.children.slice(1);
      node = node.children[0];
      path.push(0);
    }
  };
  const [first, ...others] = tree.children;
  if (first) line(first, [0], 0, others);
  return out;
}

export const pathOf = (key: string): Path => (key ? key.split(".").map(Number) : []);
