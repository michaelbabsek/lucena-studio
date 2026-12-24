// A look at the beginning of a PGN file: how many games, and which ones come first.

export interface Pairing {
  white: string;
  black: string;
  result: string;
  year: string;
  event: string;
}
export interface Preview {
  games: number;
  /** False when `games` is extrapolated from the beginning of the file. */
  exact: boolean;
  first: Pairing[];
}

const TAG = /^\s*\[(\w+)\s+"(.*)"\s*\]\s*$/;
const HEAD = 512 * 1024;
const SHOWN = 5;

const known = (value: string | undefined) => (!value || /^\?+$/.test(value) ? "" : value.replace(/\\(["\\])/g, "$1"));

/** Reads the tags of every game in `text`. `size` is the length of the whole file when `text` is only its beginning. */
export function scan(text: string, size?: number): Preview {
  const first: Pairing[] = [];
  let tags: Record<string, string> | null = null;
  let games = 0;
  let lastStart = 0;
  let offset = 0;
  const keep = () => {
    if (tags && first.length < SHOWN)
      first.push({
        white: known(tags.White),
        black: known(tags.Black),
        result: known(tags.Result),
        year: /^\d{4}/.exec(tags.Date ?? tags.UTCDate ?? "")?.[0] ?? "",
        event: known(tags.Event),
      });
    tags = null;
  };
  let movetext = false;
  for (const line of text.split("\n")) {
    const tag = TAG.exec(line);
    if (tag) {
      if (!tags) {
        games++;
        lastStart = offset;
        tags = {};
      }
      tags[tag[1] as string] ??= tag[2] as string;
    } else if (line.trim()) {
      keep();
      movetext ||= /\b1\s*\.+\s*([a-h]x?[a-h]?[1-8]|[KQRBN][a-h1-8x]|O-O)/.test(line);
    }
    offset += line.length + 1;
  }
  keep();
  if (!games && movetext) return { games: 1, exact: true, first: [{ white: "", black: "", result: "", year: "", event: "" }] };
  // The last game in the excerpt is cut off, so the average comes from the complete ones before it.
  if (size && size > text.length) return { games: games > 1 ? round((size * (games - 1)) / lastStart) : games, exact: false, first };
  return { games, exact: true, first };
}

/** Two significant digits: an estimate should not look like a count. */
export const round = (n: number) => {
  if (n < 10) return Math.round(n);
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1);
  return Math.round(n / unit) * unit;
};

export type Encoding = "utf-8" | "utf-16le" | "utf-16be" | "windows-1252";

/** Older chess programs write Windows-1252. Read as UTF-8, "Müller" would lose its umlaut for good. */
export function encodingOf(bytes: Uint8Array, complete = false): Encoding {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  try {
    // `stream` forgives a character that is cut off at the end of the excerpt.
    new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: !complete });
    return "utf-8";
  } catch {
    return "windows-1252";
  }
}

export type Bytes = ReadableStream<Uint8Array<ArrayBuffer>>;

export async function headOf(stream: Bytes, limit = HEAD): Promise<Uint8Array> {
  const reader = stream.getReader();
  const out = new Uint8Array(limit);
  let used = 0;
  while (used < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    const part = value.subarray(0, limit - used);
    out.set(part, used);
    used += part.length;
  }
  await reader.cancel().catch(() => undefined);
  return out.subarray(0, used);
}

export async function preview(open: () => Bytes, size: number): Promise<Preview> {
  const head = await headOf(open());
  const text = new TextDecoder(encodingOf(head)).decode(head);
  // Sizes count bytes, the scan counts characters; for the estimate their ratio is close enough to 1 except in UTF-16.
  return scan(text, size > head.length ? (size * text.length) / head.length : undefined);
}
