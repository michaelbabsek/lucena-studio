// Where a game is worth looking at first.
import { whiteShare } from "./engine";
import type { MoveNode, Tree } from "./game";

/** Text of the comments behind each main line move, found without reading the moves themselves. */
function mainlineComments(pgn: string): string[] {
  const body = pgn.replace(/^(\s*\[[^\n]*\]\s*\n)+/, "");
  const out: string[] = [];
  let depth = 0;
  // Comments, brackets of variations, and words; a word at depth 0 that starts like a move is a move.
  for (const [token] of body.matchAll(/\{[^}]*\}|;[^\n]*|[()]|[^\s(){};]+/g)) {
    if (token === "(") depth++;
    else if (token === ")") depth--;
    else if (depth > 0) continue;
    else if (token.startsWith("{") || token.startsWith(";")) {
      if (out.length) out[out.length - 1] += token;
    } else if (/^(\d+\.+)?([KQRBNa-h][a-h1-8x]|O-O|0-0)/.test(token)) out.push("");
  }
  return out;
}

/** White's chances in percent after each main line move, as far as the PGN has evaluations. */
function chances(pgn: string): (number | undefined)[] {
  if (!pgn.includes("[%eval")) return [];
  return mainlineComments(pgn).map((text) => {
    const [, mate, value] = /\[%eval\s+(#?)([-+]?[\d.]+)/.exec(text) ?? [];
    if (value === undefined) return undefined;
    return mate ? whiteShare(null, Number(value)) : whiteShare(Number(value) * 100, null);
  });
}

/** A smaller swing than this decides nothing. */
const SWING = 15;
/** Without evaluations and marks the opening is usually over here. */
const OPENING = 20;

/**
 * Half-moves up to the turning point: the move that cost the most, by the evaluations in the PGN. Without them the last
 * move marked as a blunder, mistake or brilliant; otherwise the end of the opening, or of a shorter game.
 */
export function decisivePly(tree: Tree, pgn = ""): number {
  const line: MoveNode[] = [];
  for (let next = tree.children[0]; next; next = next.children[0]) line.push(next);
  const after = chances(pgn);
  let best = { ply: 0, swing: SWING };
  after.forEach((value, i) => {
    const before = i ? after[i - 1] : 50;
    if (value === undefined || before === undefined) return;
    const swing = Math.abs(value - before);
    if (swing > best.swing) best = { ply: i + 1, swing };
  });
  if (best.ply) return Math.min(best.ply, line.length);
  for (const nag of [4, 2, 3]) {
    const found = line.findLastIndex((n) => n.nags.includes(nag));
    if (found >= 0) return found + 1;
  }
  // A study starts with its position, and an opening line without a result with its first move.
  if (tree.headers.FEN || !/^(1-0|0-1|1\/2)/.test(tree.headers.Result ?? "")) return 0;
  // A short game was decided right at its end.
  return Math.min(OPENING, line.length);
}
