// The position while it is being set up. It may be impossible, so it is kept as plain squares.
import { Chess, IllegalSetup } from "chessops/chess";
import { makeFen, parseFen } from "chessops/fen";
import { parsePgn } from "chessops/pgn";
import { START_FEN, type Tree, mainlineEnd, parseGame } from "@/lib/game";

export interface Draft {
  /** 64 FEN letters from a8 to h1, empty strings for empty squares. */
  squares: readonly string[];
  turn: "w" | "b";
  /** Wanted castling rights, a selection of "KQkq". */
  castling: string;
  enPassant: string;
  clocks: string;
}

export const squareName = (index: number) => "abcdefgh".charAt(index % 8) + (8 - Math.floor(index / 8));

const EMPTY_SQUARES: readonly string[] = Array.from({ length: 64 }, () => "");
export const emptyDraft: Draft = { squares: EMPTY_SQUARES, turn: "w", castling: "", enPassant: "-", clocks: "0 1" };

/** Reads a FEN; missing fields get their usual values. Null if the board part is no board. */
export function draftOf(fen: string): Draft | null {
  const [board = "", turn = "w", castling = "-", enPassant = "-", half = "0", full = "1"] = fen.trim().split(/\s+/);
  const lines = board.split("/").map((line) => line.replace(/\d/g, (d) => " ".repeat(Number(d))));
  if (lines.length !== 8 || lines.some((l) => !/^[ prnbqk]{8}$/i.test(l))) return null;
  return {
    squares: [...lines.join("")].map((c) => c.trim()),
    turn: turn === "b" ? "b" : "w",
    castling: castling.replace(/[^KQkq]/g, ""),
    enPassant: /^[a-h][36]$/.test(enPassant) ? enPassant : "-",
    clocks: `${Number.parseInt(half) || 0} ${Number.parseInt(full) || 1}`,
  };
}

export const startDraft = draftOf(START_FEN) as Draft;

const at = (draft: Draft, name: string) => draft.squares["abcdefgh".indexOf(name.charAt(0)) + 8 * (8 - Number(name.charAt(1)))] ?? "";

/** Castling is only possible while king and rook stand at home. */
export function castlingAllowed(draft: Draft): string {
  const homes = { K: ["K", "e1", "R", "h1"], Q: ["K", "e1", "R", "a1"], k: ["k", "e8", "r", "h8"], q: ["k", "e8", "r", "a8"] } as const;
  return Object.entries(homes)
    .filter(([, [king, e, rook, corner]]) => at(draft, e) === king && at(draft, corner) === rook)
    .map(([right]) => right)
    .join("");
}

/** Squares behind a pawn that may just have moved two steps and that an enemy pawn can take. */
export function enPassantSquares(draft: Draft): string[] {
  const white = draft.turn === "w";
  const [own, other] = white ? ["P", "p"] : ["p", "P"];
  const [pawnRank, target, origin] = white ? [5, 6, 7] : [4, 3, 2];
  return [..."abcdefgh"].filter((file, i, files) => {
    const beside = [files[i - 1], files[i + 1]].some((f) => f && at(draft, `${f}${pawnRank}`) === own);
    return beside && at(draft, `${file}${pawnRank}`) === other && !at(draft, `${file}${target}`) && !at(draft, `${file}${origin}`);
  }).map((file) => `${file}${target}`);
}

export function fenOf(draft: Draft): string {
  const rows = Array.from({ length: 8 }, (_, r) => draft.squares.slice(r * 8, r * 8 + 8).map((p) => p || "1").join("").replace(/1+/g, (ones) => String(ones.length)));
  const allowed = castlingAllowed(draft);
  const castling = [..."KQkq"].filter((c) => draft.castling.includes(c) && allowed.includes(c)).join("") || "-";
  const enPassant = enPassantSquares(draft).includes(draft.enPassant) ? draft.enPassant : "-";
  return `${rows.join("/")} ${draft.turn} ${castling} ${enPassant} ${draft.clocks}`;
}

export type Problem = "empty" | "kings" | "manyWhite" | "manyBlack" | "pawns" | "check" | "other";

/** Why nobody can play from this position, or null. */
export function problemOf(draft: Draft): Problem | null {
  const count = (test: RegExp) => draft.squares.filter((p) => test.test(p)).length;
  if (!count(/./)) return "empty";
  if (count(/K/) !== 1 || count(/k/) !== 1) return "kings";
  if (count(/[A-Z]/) > 16 || count(/P/) > 8) return "manyWhite";
  if (count(/[a-z]/) > 16 || count(/p/) > 8) return "manyBlack";
  const setup = parseFen(fenOf(draft));
  if (setup.isErr) return "other";
  const position = Chess.fromSetup(setup.value);
  if (position.isOk) return null;
  if (position.error.message === IllegalSetup.PawnsOnBackrank) return "pawns";
  return position.error.message === IllegalSetup.OppositeCheck ? "check" : "other";
}

export type Pasted =
  | { type: "position"; draft: Draft }
  | { type: "game"; tree: Tree; end: string; /** Further games in the text, which are ignored. */ more: number; /** Half-moves that could not be read. */ lost: number }
  | { type: "unknown" };

/** Recognises what was pasted: a FEN, a game, or a PGN that only holds a position. */
export function readPasted(text: string): Pasted {
  const draft = draftOf(text);
  if (draft) return { type: "position", draft };
  const games = parsePgn(text);
  const first = games[0];
  if (!first) return { type: "unknown" };
  const tree = parseGame(text);
  if (!tree.children.length) {
    const position = first.headers.get("FEN") && draftOf(tree.start);
    return position ? { type: "position", draft: position } : { type: "unknown" };
  }
  const path = mainlineEnd(tree, []);
  let end = tree.children[0];
  while (end?.children[0]) end = end.children[0];
  return { type: "game", tree, end: end?.fen ?? tree.start, more: games.length - 1, lost: [...first.moves.mainline()].length - path.length };
}

/** The same position in the usual spelling. */
export const cleanFen = (draft: Draft) => makeFen(parseFen(fenOf(draft)).unwrap());
