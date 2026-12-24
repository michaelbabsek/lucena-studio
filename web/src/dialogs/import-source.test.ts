// @vitest-environment node
import { deflateRawSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { preview, scan } from "./import-preview";
import { SourceError, contentOf, expand } from "./import-source";

const game = (white: string, black = "B") => `[Event "Open"]\n[White "${white}"]\n[Black "${black}"]\n[Date "1999.05.??"]\n[Result "1-0"]\n\n1. e4 { [%clk 1:00]\n[a note in brackets] } e5 1-0\n\n`;
const file = (name: string, ...parts: BlobPart[]) => new File(parts, name, { lastModified: 1 });
const text = async (f: File) => (await contentOf((await expand(f))[0]!)).text();

/** A minimal archive: local headers, directory, end record. Sizes that readers must not take from the local header are 0. */
function zip(entries: [name: string, content: string, method: 0 | 8][]) {
  const encode = (s: string) => new TextEncoder().encode(s);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const directory: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  const add = (list: Uint8Array<ArrayBuffer>[], size: number, fields: [number, number, 2 | 4][]) => {
    const view = new DataView(new ArrayBuffer(size));
    for (const [at, value, width] of fields) width === 2 ? view.setUint16(at, value, true) : view.setUint32(at, value, true);
    list.push(new Uint8Array(view.buffer));
  };
  for (const [name, content, method] of entries) {
    const raw = encode(content);
    const data = method ? new Uint8Array(deflateRawSync(raw)) : raw;
    const title = encode(name);
    add(parts, 30, [[0, 0x04034b50, 4], [8, method, 2], [26, title.length, 2], [28, 4, 2]]);
    parts.push(title, new Uint8Array(4), data);
    add(directory, 46, [[0, 0x02014b50, 4], [10, method, 2], [20, data.length, 4], [24, raw.length, 4], [28, title.length, 2], [42, offset, 4]]);
    directory.push(title);
    offset += 34 + title.length + data.length;
  }
  const length = directory.reduce((n, d) => n + d.length, 0);
  add(directory, 22, [[0, 0x06054b50, 4], [12, length, 4], [16, offset, 4]]);
  return file("games.zip", ...parts, ...directory, "comment");
}

describe("scan", () => {
  it("counts games by their tag sections and keeps the first pairings", () => {
    const out = scan(Array.from({ length: 7 }, (_, i) => game(`W${i}`)).join("").replaceAll("\n", "\r\n"));
    expect(out).toMatchObject({ games: 7, exact: true });
    expect(out.first).toHaveLength(5);
    expect(out.first[0]).toEqual({ white: "W0", black: "B", result: "1-0", year: "1999", event: "Open" });
  });
  it("accepts bare moves and rejects other text", () => {
    expect(scan("1. e4 e5 2. Nf3 *").games).toBe(1);
    expect(scan("Dear diary, 1. buy milk").games).toBe(0);
    expect(scan("").games).toBe(0);
  });
  it("extrapolates from the beginning of a long file", async () => {
    const long = game("Someone").repeat(20_000);
    const out = await preview(() => file("a.pgn", long).stream(), long.length);
    expect(out).toMatchObject({ games: 20_000, exact: false });
  });
});

describe("sources", () => {
  it("keeps umlauts from Windows-1252, UTF-16 and UTF-8 files", async () => {
    const pgn = game("Müller");
    const latin = Uint8Array.from(pgn, (c) => c.charCodeAt(0));
    const wide = new Uint8Array([0xff, 0xfe, ...Array.from(pgn).flatMap((c) => [c.charCodeAt(0), 0])]);
    for (const content of [pgn, latin, wide]) expect(await text(file("a.pgn", content))).toBe(pgn);
    // The umlaut may come long after the excerpt that the preview reads.
    expect(await text(file("a.pgn", game("A").repeat(9000), latin))).toBe(game("A").repeat(9000) + pgn);
  });
  it("unpacks GZ and ZIP archives", async () => {
    expect(await text(file("a.pgn.gz", new Uint8Array(gzipSync(game("Zipped")))))).toBe(game("Zipped"));
    const found = await expand(zip([["x/one.pgn", game("One"), 8], ["readme.txt", "no", 0], ["__MACOSX/one.pgn", "no", 0], ["two.PGN", game("Two"), 0]]));
    expect(found.map((s) => s.name)).toEqual(["one.pgn", "two.PGN"]);
    expect(await Promise.all(found.map(async (s) => (await contentOf(s)).text()))).toEqual([game("One"), game("Two")]);
  });
  it("says why a file cannot be used", async () => {
    const problem = (f: File) => expand(f).then(() => null, (e: unknown) => (e instanceof SourceError ? e.problem : e));
    expect(await problem(file("a.pgn"))).toBe("empty");
    expect(await problem(file("a.cbh", "x"))).toBe("binary");
    expect(await problem(file("a.pgn", new Uint8Array([1, 0, 2])))).toBe("binary");
    expect(await problem(file("a.pgn.zst", new Uint8Array([0x28, 0xb5, 0x2f, 0xfd])))).toBe("packed");
    expect(await problem(zip([["readme.txt", "no", 0]]))).toBe("noPgn");
    expect(await problem(file("a.zip", new Uint8Array([0x50, 0x4b, 3, 4, 9])))).toBe("unreadable");
  });
});
