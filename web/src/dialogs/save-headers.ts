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

export interface GameDetails {
  White: string;
  Black: string;
  WhiteElo: string;
  BlackElo: string;
  Result: string;
  Date: string;
  Event: string;
  Site: string;
  Round: string;
}

/** The stored details; a game that ended on the board fills in its result. */
export function detailsOf(tree: Tree): GameDetails {
  const value = (name: string) => header(tree, name);
  const end = boardInfo(fenAt(tree, mainlineEnd(tree, [])));
  const played = !end.over ? "*" : !end.check ? "1/2-1/2" : end.turn === "white" ? "0-1" : "1-0";
  const result = value("Result");
  return {
    White: value("White"),
    Black: value("Black"),
    WhiteElo: value("WhiteElo"),
    BlackElo: value("BlackElo"),
    Result: ["1-0", "0-1", "1/2-1/2"].includes(result) ? result : played,
    Date: isoDate(value("Date")),
    Event: value("Event"),
    Site: value("Site"),
    Round: value("Round"),
  };
}

const REQUIRED = ["Event", "Site", "Date", "Round", "White", "Black", "Result"];

/** Headers for the PGN: the seven required ones first, other known ones kept, empty optional ones dropped. */
export function headersOf(old: Record<string, string>, details: GameDetails): Record<string, string> {
  const values: Record<string, string> = { ...old, ...details, Date: pgnDate(details.Date) ?? "????.??.??" };
  const names = [...REQUIRED, ...Object.keys(values).filter((n) => !REQUIRED.includes(n))];
  return Object.fromEntries(names.map((n) => [n, values[n]?.trim() || (REQUIRED.includes(n) ? "?" : "")] as const).filter(([, v]) => v));
}
