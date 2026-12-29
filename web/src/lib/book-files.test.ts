// @vitest-environment node
import { describe, expect, it } from "vitest";
import { contentOf, expand } from "@/dialogs/import-source";
import { countMoves, readBook } from "./book";
import { bookPgn, fileNames, guessSide, readBookFile } from "./book-files";
import { zip } from "./zip";

const tree = (pgn: string) => readBook(pgn).tree;
const COURSE = "1. e4 {Best \"by\" test} c5 (1... e5 2. Nf3) (1... e6 2. d4) 2. Nf3 $1 d6 (2... Nc6 3. Bb5) 3. d4 *";

describe("repertoires as files", () => {
  it("come back from an archive as they were", async () => {
    const books = [
      { name: "Königsindisch: 4 Bauern / ♔", side: "black" as const, tree: tree("1. d4 Nf6 2. c4 g6 {Fianchetto} *") },
      { name: "Najdorf", side: "white" as const, tree: tree(COURSE) },
      { name: "najdorf", side: "black" as const, tree: tree(COURSE) },
    ];
    const names = fileNames(books.map((b) => b.name));
    expect(names).toEqual(["Königsindisch- 4 Bauern - ♔.pgn", "Najdorf.pgn", "najdorf (2).pgn"]);
    const archive = await zip(books.map((b, i) => ({ name: names[i]!, text: bookPgn(b) })));
    const sources = await expand(new File([archive], "repertoires.zip"));
    expect(sources.map((s) => s.name)).toEqual(names);
    const read = await Promise.all(sources.map(async (s) => readBookFile(s.name, await (await contentOf(s)).text())));
    expect(read.map(({ name, side }) => ({ name, side }))).toEqual(books.map(({ name, side }) => ({ name, side })));
    expect(read.map((r) => r.tree.children)).toEqual(books.map((b) => b.tree.children));
    expect(read[1]!.moves).toBe(countMoves(books[1]!.tree.children));
  });

  it("take the name of the file and the colour of the chapters from elsewhere", () => {
    const study = '[Event "My study: Chapter 1"]\n[ChapterName "Chapter 1"]\n[Orientation "black"]\n\n1. e4 c5 *\n\n[Event "My study: Chapter 2"]\n[Orientation "black"]\n\n1. d4 Nf6 *';
    expect(readBookFile("Against all.pgn", study)).toMatchObject({ name: "Against all", side: "black", moves: 4 });
    expect(readBookFile("Italian.pgn", "")).toMatchObject({ name: "Italian", moves: 0 });
  });

  it("guess the colour from the name, or from who has the choice", () => {
    const { children } = tree(COURSE);
    expect(guessSide("Lines", children)).toBe("white");
    expect(guessSide("Schwarz gegen 1.e4", children)).toBe("black");
    expect(guessSide("Whitehall", tree("1. e4 (1. d4 d5) (1. c4 e5) 1... c5 *").children)).toBe("black");
  });
});
