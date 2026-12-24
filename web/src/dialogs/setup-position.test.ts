import { expect, it } from "vitest";
import { START_FEN } from "@/lib/game";
import { castlingAllowed, cleanFen, draftOf, emptyDraft, enPassantSquares, fenOf, problemOf, readPasted, startDraft } from "./setup-position";

const draft = (fen: string) => draftOf(fen)!;

it("keeps a FEN unchanged and fills in missing fields", () => {
  expect(fenOf(startDraft)).toBe(START_FEN);
  expect(fenOf(draft("1K1k4/1P6/8/8/8/8/r7/2R5"))).toBe("1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1");
  expect(draftOf("hello")).toBeNull();
  expect(draftOf("8/8/8/8/8/8/8/9 w - -")).toBeNull();
});

it("drops castling rights when king or rook have left", () => {
  const moved = draft("r3k2r/8/8/8/8/8/8/R3K1R1 w KQkq - 0 1");
  expect(castlingAllowed(moved)).toBe("Qkq");
  expect(fenOf(moved)).toContain(" Qkq ");
});

it("offers en passant only where a pawn can take", () => {
  expect(enPassantSquares(draft("4k3/8/8/3pP3/8/8/8/4K3 w - - 0 1"))).toEqual(["d6"]);
  expect(enPassantSquares(draft("4k3/8/8/3p4/8/8/8/4K3 w - - 0 1"))).toEqual([]);
  expect(enPassantSquares(draft("4k3/8/8/8/3pP3/8/8/4K3 b - - 0 1"))).toEqual(["e3"]);
  expect(cleanFen({ ...draft("4k3/8/8/3pP3/8/8/8/4K3 w - - 0 1"), enPassant: "d6" })).toContain(" d6 ");
});

it("explains impossible positions", () => {
  const cases = {
    empty: emptyDraft,
    kings: draft("8/8/8/8/8/8/8/K7 w - - 0 1"),
    pawns: draft("P3k3/8/8/8/8/8/8/4K3 w - - 0 1"),
    check: draft("4k3/8/8/8/8/8/8/4RK2 w - - 0 1"),
    manyWhite: draft("4k3/8/8/8/8/P7/PPPPPPPP/4K3 w - - 0 1"),
  };
  for (const [problem, position] of Object.entries(cases)) expect(problemOf(position)).toBe(problem);
  expect(problemOf(startDraft)).toBeNull();
});

it("recognises pasted text", () => {
  expect(readPasted(START_FEN).type).toBe("position");
  expect(readPasted('[FEN "4k3/8/8/8/8/8/8/4KQ2 w - - 0 1"]\n\n*')).toMatchObject({ type: "position" });
  expect(readPasted("1. e4 e5 2. Nf3 *")).toMatchObject({ type: "game", lost: 0, more: 0 });
  expect(readPasted("1. e4 e5 2. Ke3 Nc6 *")).toMatchObject({ type: "game", lost: 2 });
  expect(readPasted('[White "A"]\n\n1. e4 *\n\n[White "B"]\n\n1. d4 *')).toMatchObject({ type: "game", more: 1 });
  expect(readPasted("good morning").type).toBe("unknown");
});
