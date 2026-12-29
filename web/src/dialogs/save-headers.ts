import { type Tree, boardInfo, fenAt, header, mainlineEnd } from "@/lib/game";

/** "17.5.1910", "1910-05-17", "1910-05" or "1910" as a PGN date with question marks for what is unknown; null if unreadable. */
export function pgnDate(text: string): string | null {
  const value = text.trim();
  if (!value) return "????.??.??";
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value);
  const iso = /^(\d{4})(?:[-./](\d{1,2})(?:[-./](\d{1,2}))?)?$/.exec(value);
  const [year, month, day] = german ? [german[3], german[2], german[1]] : iso ? [iso[1], iso[2], iso[3]] : [];
  if (!year) return null;
  const [m, d] = [Number(month ?? 1), Number(day ?? 1)];
  const real = new Date(Date.UTC(Number(year), m - 1, d));
  if (real.getUTCMonth() !== m - 1 || real.getUTCDate() !== d) return null;
  return [year, month?.padStart(2, "0") ?? "??", day?.padStart(2, "0") ?? "??"].join(".");
}

/** The known part of a PGN date, "1910-05". */
export const isoDate = (date: string) => date.replaceAll(".", "-").replace(/-?\?.*/, "");

const REQUIRED = ["Event", "Site", "Date", "Round", "White", "Black", "Result"] as const;
/** Headers with a field of their own. */
const FIELDS = [...REQUIRED, "WhiteElo", "BlackElo", "ECO", "TimeControl"] as const;
export type FieldName = (typeof FIELDS)[number];
/** They say how the moves are to be read, so nobody changes them by hand. */
const FIXED = ["SetUp", "FEN", "Variant"];

export interface Other {
  name: string;
  value: string;
}
export type GameDetails = Record<FieldName, string> & {
  /** All other headers. */
  others: Other[];
};

/** The backend keeps no more. */
export const MAX_OTHERS = 40;

/** The stored details; a game that ended on the board fills in its result. */
export function detailsOf(tree: Tree): GameDetails {
  const end = boardInfo(fenAt(tree, mainlineEnd(tree, [])));
  const played = !end.over ? "*" : !end.check ? "1/2-1/2" : end.turn === "white" ? "0-1" : "1-0";
  const values = Object.fromEntries(FIELDS.map((name) => [name, header(tree, name)])) as Record<FieldName, string>;
  const taken: readonly string[] = [...FIELDS, ...FIXED];
  return {
    ...values,
    Result: ["1-0", "0-1", "1/2-1/2"].includes(values.Result) ? values.Result : played,
    Date: isoDate(values.Date),
    others: Object.entries(tree.headers).filter(([name]) => !taken.includes(name)).map(([name, value]) => ({ name, value })),
  };
}

/** What is wrong with the name of another header. Rows without a value are left out when saving, so they are never wrong. */
export function nameProblem(others: readonly Other[], index: number): "invalid" | "taken" | null {
  const { name = "", value = "" } = others[index] ?? {};
  if (!value.trim()) return null;
  if (!/^\w{1,40}$/.test(name.trim())) return "invalid";
  const same = (other: string) => other.toLowerCase() === name.trim().toLowerCase();
  return [...FIELDS, ...FIXED].some(same) || others.slice(0, index).some((o) => o.value.trim() && same(o.name.trim())) ? "taken" : null;
}

export const complete = (details: GameDetails) => pgnDate(details.Date) !== null && details.others.every((_, i) => !nameProblem(details.others, i));

/** Headers for the PGN: the seven required ones first, those of the start position kept, empty optional ones dropped. */
export function headersOf(old: Record<string, string>, { others, ...fields }: GameDetails): Record<string, string> {
  const values: [string, string][] = [
    ...FIELDS.map((name): [string, string] => [name, name === "Date" ? (pgnDate(fields.Date) ?? "????.??.??") : fields[name]]),
    ...others.map(({ name, value }): [string, string] => [name.trim(), value]),
    ...FIXED.map((name): [string, string] => [name, old[name] ?? ""]),
  ];
  const required: readonly string[] = REQUIRED;
  return Object.fromEntries(values.map(([name, value]) => [name, value.trim() || (required.includes(name) ? "?" : "")]).filter(([, value]) => value));
}

/** A game of the backend with other headers. The moves and all notes stay as they are, letter by letter. */
export function withHeaders(pgn: string, headers: Record<string, string>): string {
  const lines = pgn.split("\n");
  const from = lines.findIndex((line) => !/^\[\w+ ".*"\]\s*$/.test(line));
  const moves = lines.slice(Math.max(from, 0)).join("\n").trim().replace(/(?:1-0|0-1|1\/2-1\/2|\*)$/, "");
  const block = Object.entries(headers).map(([name, value]) => `[${name} "${value.replace(/[\\"]/g, "\\$&")}"]\n`);
  return `${block.join("")}\n${moves}${/\s$/.test(moves) || !moves ? "" : " "}${headers.Result ?? "*"}\n`;
}
