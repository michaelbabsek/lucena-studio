// Turns chosen files into PGN sources. ZIP and GZ archives are unpacked here with the browser's own decompressor.
import { type Bytes, encodingOf } from "./import-preview";

export interface Source {
  /** The same file added twice has the same key. */
  key: string;
  name: string;
  size: number;
  open: () => Bytes;
  /** Set when the file is not packed: it can be uploaded as it is. */
  file?: File;
}

export type Problem = "unreadable" | "packed" | "binary" | "noPgn" | "empty";
export class SourceError extends Error {
  constructor(readonly problem: Problem) {
    super(problem);
  }
}

const starts = (bytes: Uint8Array, ...magic: number[]) => magic.every((b, i) => bytes[i] === b);
export const importable = (name: string) => /\.(pgn|zip|gz)$/i.test(name);

export async function expand(file: File): Promise<Source[]> {
  let head: Uint8Array;
  try {
    head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  } catch {
    // A dropped folder looks like a file until it is read.
    throw new SourceError("unreadable");
  }
  const key = `${file.webkitRelativePath || file.name}/${file.size}/${file.lastModified}`;
  if (!head.length) throw new SourceError("empty");
  if (starts(head, 0x50, 0x4b, 3, 4)) return zip(file, key);
  if (starts(head, 0x1f, 0x8b)) {
    const end = new DataView(await file.slice(-4).arrayBuffer());
    const open = () => file.stream().pipeThrough(new DecompressionStream("gzip"));
    return [{ key, name: file.name.replace(/\.gz$/i, ""), size: Math.max(end.getUint32(0, true), file.size), open }];
  }
  // zstd, 7z, bzip2, RAR
  if (starts(head, 0x28, 0xb5, 0x2f, 0xfd) || starts(head, 0x37, 0x7a, 0xbc, 0xaf) || starts(head, 0x42, 0x5a, 0x68) || starts(head, 0x52, 0x61, 0x72, 0x21))
    throw new SourceError("packed");
  const wide = encodingOf(head).startsWith("utf-16");
  if (/\.(cb[a-z]|si4|sg4|sn4|si5|scid)$/i.test(file.name) || (!wide && head.includes(0))) throw new SourceError("binary");
  return [{ key, name: file.name, size: file.size, open: () => file.stream(), file }];
}

async function zip(file: File, key: string): Promise<Source[]> {
  // The directory sits at the end, before a comment of at most 64 KB.
  const tail = new DataView(await file.slice(-65_557).arrayBuffer());
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new SourceError("unreadable");
  const [length, start] = [tail.getUint32(end + 12, true), tail.getUint32(end + 16, true)];
  const directory = new DataView(await file.slice(start, start + length).arrayBuffer());
  const out: Source[] = [];
  for (let at = 0; at + 46 <= directory.byteLength && directory.getUint32(at, true) === 0x02014b50; ) {
    const [encrypted, method] = [directory.getUint16(at + 8, true) & 1, directory.getUint16(at + 10, true)];
    const [packed, size] = [directory.getUint32(at + 20, true), directory.getUint32(at + 24, true)];
    const [nameLength, extra, comment] = [28, 30, 32].map((o) => directory.getUint16(at + o, true)) as [number, number, number];
    const header = directory.getUint32(at + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(directory.buffer, at + 46, nameLength));
    at += 46 + nameLength + extra + comment;
    if (!/\.pgn$/i.test(name) || name.startsWith("__MACOSX/") || !size) continue;
    if (encrypted || (method !== 0 && method !== 8)) throw new SourceError("packed");
    const local = new DataView(await file.slice(header, header + 30).arrayBuffer());
    if (local.byteLength < 30 || local.getUint32(0, true) !== 0x04034b50) throw new SourceError("unreadable");
    const data = header + 30 + local.getUint16(26, true) + local.getUint16(28, true);
    const body = file.slice(data, data + packed);
    const open = () => (method === 0 ? body.stream() : body.stream().pipeThrough(new DecompressionStream("deflate-raw")));
    out.push({ key: `${key}/${name}`, name: name.split("/").at(-1) as string, size, open });
  }
  if (!out.length) throw new SourceError("noPgn");
  return out;
}

/** The whole source as UTF-8, ready to upload. Large blobs stay on disk, not in memory. */
export async function contentOf(source: Source): Promise<Blob> {
  const encoding = await encodingOfAll(source.open());
  if (encoding === "utf-8") return source.file ?? new Response(source.open()).blob();
  const decoded = source.open().pipeThrough(new TextDecoderStream(encoding)).pipeThrough(new TextEncoderStream());
  return new Response(decoded).blob();
}

async function encodingOfAll(stream: Bytes) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const reader = stream.getReader();
  let first = true;
  for (;;) {
    const { done, value } = await reader.read();
    if (first && value) {
      const encoding = encodingOf(value);
      if (encoding !== "utf-8") return void reader.cancel().catch(() => undefined), encoding;
    }
    first = false;
    try {
      decoder.decode(value, { stream: !done });
    } catch {
      void reader.cancel().catch(() => undefined);
      return "windows-1252" as const;
    }
    if (done) return "utf-8" as const;
  }
}
