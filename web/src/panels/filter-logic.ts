// What the filter line knows without drawing: its fields, their chips, and what typed text can mean.
import type { Count, Filter, Speed } from "@/lib/api";
import { SPEEDS, TAGS, type Translate, plain, speedName, tagName } from "./filter-names";
import { clean, parseDate } from "./games-filters";

/** Whose side the games are seen from: the user, the player of the window, or nobody (then the `player` of the filter). */
export type View = "player" | undefined;
export type Field = "player" | "opponent" | "color" | "result" | "elo" | "date" | "speeds" | "eco" | "event" | "moves" | "annotated" | "position" | "fen" | `tag:${string}`;

/** The backend takes no more headers at once. */
const MAX_TAGS = 10;
/** Of use to programs only. They are found by typing, but not offered. */
const TECHNICAL = /^(UTC|FEN$|SetUp$|PlyCount$|Variant$|FideId$|RatingDiff$|Current|Timezone$|StartTime$|EndTime$|GameId$|Link$|Source)|(URL|Url|Id|ID)$/;

const tagOf = (field: Field) => (field.startsWith("tag:") ? field.slice(4) : undefined);
export const isRange = (field: Field): field is "elo" | "date" | "moves" => field === "elo" || field === "date" || field === "moves";
/** Fields with free text, whose values the backend knows. */
export const isText = (field: Field) => field === "player" || field === "opponent" || field === "eco" || field === "event" || field.startsWith("tag:");
/** Win, loss, colour and opponent only have a meaning for somebody. */
export const isSided = (filter: Filter, view: View) => !!view || !!filter.player;
/** Who is looked for when a name is typed. Among own games the opponent is the `player` of the filter. */
export const personField = (filter: Filter, view: View): "player" | "opponent" => (view === "player" || (!view && filter.player) ? "opponent" : "player");

export function fieldName(field: Field, t: Translate): string {
  const tag = tagOf(field);
  if (tag !== undefined) return tagName(tag, t);
  return t(`filter.field.${field as Exclude<Field, `tag:${string}`>}`);
}

/** The filter with a change, without what makes no sense any more. */
export function changed(filter: Filter, change: Partial<Filter>, view: View): Filter {
  const next = clean({ ...filter, ...change }, !!view);
  if (view === "player") delete next.player;
  return next;
}

export function without(filter: Filter, field: Field, view: View): Filter {
  const tag = tagOf(field);
  if (tag !== undefined) return changed(filter, { tags: { ...filter.tags, [tag]: "" } }, view);
  if (field === "elo") return changed(filter, { minElo: undefined, maxElo: undefined, eloOf: undefined }, view);
  if (field === "date") return changed(filter, { from: undefined, to: undefined }, view);
  if (field === "moves") return changed(filter, { minMoves: undefined, maxMoves: undefined }, view);
  return changed(filter, { [field]: undefined }, view);
}

export interface Chip {
  field: Field;
  /** As short as possible; `title` says it in full. */
  label: string;
  title: string;
}

const bounds = (from: string | undefined, to: string | undefined) => (from && to ? (from === to ? from : `${from}–${to}`) : from ? `≥ ${from}` : to ? `≤ ${to}` : "");
const digits = (n: number | undefined) => (n === undefined ? undefined : String(n));

const RESULTS = {
  win: ["W", "filter.result.win"],
  draw: ["D", "filter.result.draw"],
  loss: ["L", "filter.result.loss"],
  "1-0": ["1–0", "filter.result.white"],
  "1/2-1/2": ["½–½", "filter.result.draw"],
  "0-1": ["0–1", "filter.result.black"],
  "*": ["*", "filter.result.open"],
} as const;

export function eloName(filter: Filter, view: View, t: Translate): string {
  const of = filter.eloOf ?? (view ? "opponent" : "both");
  return t(`filter.elo.${of}`);
}

/** One chip per field, in the order in which the fields are offered. */
export function chipsOf(filter: Filter, view: View, t: Translate, date: (iso: string) => string): Chip[] {
  const out: Chip[] = [];
  const add = (field: Field, label: string, value = label) => out.push({ field, label, title: t("filter.chip", { field: fieldName(field, t), value }) });
  const versus = (name: string) => t("filter.versus", { name: plain(name) });
  if (filter.player) add("player", plain(filter.player), plain(filter.player));
  if (filter.opponent) add("opponent", versus(filter.opponent), plain(filter.opponent));
  if (filter.color) add("color", t(`common.${filter.color}`));
  const drawn = filter.result === "1/2-1/2" && isSided(filter, view);
  const result = filter.result && RESULTS[(drawn ? "draw" : filter.result) as keyof typeof RESULTS];
  if (result) add("result", result[0], t(result[1]));
  const elo = bounds(digits(filter.minElo), digits(filter.maxElo));
  if (elo) {
    const label = filter.eloOf === "own" ? eloName(filter, view, t) : filter.eloOf === "opponent" && !view ? t("filter.elo.short") : t("filter.field.elo");
    out.push({ field: "elo", label: `${label} ${elo}`, title: t("filter.chip", { field: `${t("filter.field.elo")} (${eloName(filter, view, t)})`, value: elo }) });
  }
  const dates = bounds(filter.from && date(filter.from), filter.to && date(filter.to));
  if (dates) add("date", dates);
  if (filter.speeds?.length) add("speeds", filter.speeds.map((s) => speedName(s, t)).join(" + "));
  if (filter.eco) add("eco", filter.eco.toUpperCase());
  if (filter.event) add("event", plain(filter.event));
  const moves = bounds(digits(filter.minMoves), digits(filter.maxMoves));
  if (moves) add("moves", `${t("filter.field.moves")} ${moves}`, moves);
  for (const [tag, text] of Object.entries(filter.tags ?? {})) {
    const value = plain(text);
    // "GM" and "Berlin" speak for themselves, "4" does not.
    add(`tag:${tag}`, tag !== "Round" && tag !== "Board" && /\p{L}/u.test(value) ? value : `${tagName(tag, t)} ${value}`, value);
  }
  if (filter.annotated) out.push({ field: "annotated", label: t("filter.field.annotated"), title: t("filter.field.annotated") });
  if (filter.fen) out.push({ field: "fen", label: t("filter.position"), title: t("filter.field.fen") });
  return out;
}

/** The fields to choose from, the frequent ones first, and those that are only found by typing. */
export function fieldsOf(filter: Filter, view: View, position: boolean, headers: readonly Count[]): { main: Field[]; more: Field[]; hidden: Field[] } {
  const main: Field[] = [];
  if (personField(filter, view) === "player" || !view) main.push("player");
  if (personField(filter, view) === "opponent") main.push("opponent");
  if (isSided(filter, view)) main.push("color");
  main.push("result", "elo", "date", "speeds", "eco", "event", "moves", "annotated");
  if (position) main.push("position");
  const full = Object.keys(filter.tags ?? {}).length >= MAX_TAGS;
  const names = headers.map((h) => h.value).filter((name) => !full || filter.tags?.[name]);
  const known = TAGS.filter((name) => names.includes(name));
  const all = [...known, ...names.filter((name) => !known.includes(name as (typeof TAGS)[number]))];
  const field = (name: string): Field => `tag:${name}`;
  return { main, more: all.filter((n) => !TECHNICAL.test(n)).map(field), hidden: all.filter((n) => TECHNICAL.test(n)).map(field) };
}

export interface Choice {
  value: string;
  label: string;
}

export function choicesOf(field: Field, filter: Filter, view: View, t: Translate): Choice[] {
  if (field === "color") return (["white", "black"] as const).map((value) => ({ value, label: t(`common.${value}`) }));
  if (field === "speeds") return SPEEDS.map((value) => ({ value, label: speedName(value, t) }));
  if (field !== "result") return [];
  const sided = isSided(filter, view);
  return (sided ? (["win", "1/2-1/2", "loss", "1-0", "0-1", "*"] as const) : (["1-0", "1/2-1/2", "0-1", "*"] as const)).map((value) => ({ value, label: t(RESULTS[value][1]) }));
}

export const isChosen = (field: Field, value: string, filter: Filter) => (field === "speeds" ? !!filter.speeds?.includes(value as Speed) : field === "color" ? filter.color === value : filter.result === value);

/** What choosing an entry of a list changes; a speed is added to the others or taken away. */
export function choose(field: Field, value: string, filter: Filter): Partial<Filter> {
  if (field !== "speeds") return { [field]: value };
  const speeds = filter.speeds ?? [];
  return { speeds: speeds.includes(value as Speed) ? speeds.filter((s) => s !== value) : [...speeds, value as Speed] };
}

/** `exact` asks for this value only, otherwise the text may be a part of it. */
export function textChange(field: Field, value: string, exact: boolean, filter: Filter): Partial<Filter> | null {
  const text = value.trim();
  if (!text) return null;
  if (field === "eco") return /^[a-e]\d{0,2}$/i.test(text) ? { eco: text.toUpperCase() } : null;
  const wanted = exact ? `"${text}"` : text;
  const tag = tagOf(field);
  return tag === undefined ? { [field]: wanted } : { tags: { ...filter.tags, [tag]: wanted } };
}

/** The text of a field as the user would type it. */
export const textOf = (field: Field, filter: Filter): string => {
  const tag = tagOf(field);
  const value = tag === undefined ? filter[field as "player" | "opponent" | "eco" | "event"] : filter.tags?.[tag];
  return value ? plain(value) : "";
};

export const wholeNumber = (text: string) => (/^\d{1,4}$/.test(text.trim()) ? String(Number(text)) : null);

export function rangeOf(field: "elo" | "date" | "moves", filter: Filter): [string, string] {
  if (field === "date") return [filter.from ?? "", filter.to ?? ""];
  return field === "elo" ? [digits(filter.minElo) ?? "", digits(filter.maxElo) ?? ""] : [digits(filter.minMoves) ?? "", digits(filter.maxMoves) ?? ""];
}

/** Null if one of the two texts is not usable. Limits in the wrong order are swapped. */
export function rangeChange(field: "elo" | "date" | "moves", from: string, to: string): Partial<Filter> | null {
  const read = (text: string) => (!text.trim() ? undefined : field === "date" ? parseDate(text) : wholeNumber(text));
  let [low, high] = [read(from), read(to)];
  if (low === null || high === null) return null;
  if (low && high && (field === "date" ? low > high && !low.startsWith(high) : Number(low) > Number(high))) [low, high] = [high, low];
  if (field === "date") return { from: low, to: high };
  const [min, max] = [low, high].map((n) => (n ? Number(n) : undefined));
  return field === "elo" ? { minElo: min, maxElo: max } : { minMoves: min, maxMoves: max };
}

/** Reads "2400", "2400-2600", "≥ 2400", "2400+" and "<2600" as two limits. */
export function parseLimits(text: string): [string, string] | null {
  const value = text.trim();
  const above = /^(?:>=?|≥)\s*(.+)$/.exec(value) ?? /^(.+?)\s*(?:\+|–|-)$/.exec(value);
  if (above) return [above[1] as string, ""];
  const below = /^(?:<=?|≤|–)\s*(.+)$/.exec(value);
  if (below) return ["", below[1] as string];
  const both = /^(\d+)\s*[-–]\s*(\d{3,})$/.exec(value) ?? /^(\d{1,3})\s*[-–]\s*(\d{1,3})$/.exec(value) ?? /^(.+?)(?:\s+-\s+|\s*–\s*)(.+)$/.exec(value);
  if (both) return [both[1] as string, both[2] as string];
  return value ? [value, value] : null;
}

/** A single rating or number of moves is the least one, a single date is that year, month or day. */
function limits(field: "elo" | "date" | "moves", text: string): Partial<Filter> | null {
  const pair = parseLimits(text);
  if (!pair) return null;
  const [from, to] = pair;
  const change = rangeChange(field, from, field !== "date" && from === to ? "" : to);
  return change && Object.values(change).some((v) => v !== undefined) ? change : null;
}

export interface Suggestion {
  key: string;
  /** Before the text, in a lighter colour. */
  name?: string;
  text: string;
  games?: number;
  selected?: boolean;
  /** Takes effect at once, or else the editor of `opens` appears. */
  change?: Partial<Filter>;
  opens?: Field;
  board?: number;
}

const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" }) === 0;
const lower = (text: string) => text.toLocaleLowerCase();
/** Some word of the label begins with the text. */
const begins = (label: string, text: string) => lower(` ${label}`).includes(` ${lower(text)}`);

/** Text for one field: the value that is meant exactly, then the text as a part of names, then more values. */
export function valueSuggestions(field: Field, text: string, values: readonly Count[], filter: Filter, name?: string): Suggestion[] {
  const typed = text.trim();
  const exact = values.flatMap((v): Suggestion[] => {
    const change = textChange(field, v.value, true, filter);
    return change ? [{ key: `${field}=${v.value}`, name, text: v.value, games: v.games, change }] : [];
  });
  const part = textChange(field, typed, false, filter);
  const hit = exact.findIndex((s) => same(s.text, typed));
  if (!part) return exact;
  if (hit >= 0) return [exact[hit] as Suggestion, ...(field === "eco" ? [] : [{ key: `${field}~`, name, text: `${typed}…`, change: part }]), ...exact.filter((_, i) => i !== hit)];
  return [{ key: `${field}~`, name, text: field === "eco" ? typed.toUpperCase() : `${typed}…`, change: part }, ...exact];
}

/** "round 4" or "Site: Berlin": the field and the rest. */
export function splitField(text: string, fields: readonly Field[], t: Translate): { field: Field; rest: string } | undefined {
  const typed = lower(text.trimStart());
  let best: { field: Field; rest: string; length: number } | undefined;
  for (const field of fields) {
    for (const name of [fieldName(field, t), tagOf(field) ?? field]) {
      const next = typed.startsWith(lower(name)) ? text.trimStart().slice(name.length) : "";
      const rest = next.replace(/^\s*:|^\s+/, "").trim();
      if (rest && /^[\s:]/.test(next) && name.length > (best?.length ?? 0)) best = { field, rest, length: name.length };
    }
  }
  return best;
}

interface Typed {
  text: string;
  filter: Filter;
  view: View;
  fields: readonly Field[];
  t: Translate;
  date: (iso: string) => string;
  /** The current year, up to which a number can be a date. */
  year: number;
}

/** What typed text means without asking the backend, the most sensible first. */
export function localSuggestions({ text, filter, view, fields, t, date, year }: Typed): Suggestion[] {
  const typed = text.trim();
  if (!typed) return [];
  const has = (field: Field) => fields.includes(field);
  const out: Suggestion[] = [];
  const range = (field: "elo" | "date" | "moves", value: string) => {
    const change = limits(field, value);
    if (!change) return;
    const [from, to] = rangeOf(field, change);
    const show = (s: string) => (field === "date" && s ? date(s) : s);
    out.push({ key: `${field}=${from}-${to}`, name: fieldName(field, t), text: bounds(show(from), show(to)), change });
  };
  const listed = (field: Field, value: string) => {
    for (const choice of choicesOf(field, filter, view, t)) {
      const mark = lower(value) === choice.value.replace("1/2-1/2", "½") || value.replace("–", "-") === choice.value;
      if (mark || (value.length > 1 && begins(choice.label, value))) out.push({ key: `${field}=${choice.value}`, name: fieldName(field, t), text: choice.label, change: field === "speeds" && isChosen(field, choice.value, filter) ? {} : choose(field, choice.value, filter) });
    }
  };
  const direct = splitField(typed, fields, t);
  if (direct && isRange(direct.field)) range(direct.field, direct.rest);
  else if (direct && !isText(direct.field)) listed(direct.field, direct.rest);
  if (direct) return out;

  const first = Number(/\d+/.exec(typed)?.[0] ?? 0);
  if (/^[<>≤≥–\d][\d\s.,/<>=≤≥–+-]*$/.test(typed) && !/^(1-0|0-1|1–0|0–1|1\/2.*)$/.test(typed)) {
    if (/\d{4}/.test(typed)) {
      const dated = first >= 1800 && first <= year + 1;
      if (dated || /[./]/.test(typed)) range("date", typed);
      if (first >= 1000 && first <= 3500) range("elo", typed);
    } else if (first > 0) range("moves", typed);
  }
  if (/^[a-e]\d{1,2}$/i.test(typed)) out.push({ key: "eco~", name: fieldName("eco", t), text: typed.toUpperCase(), change: { eco: typed.toUpperCase() } });
  if (/^w?(gm|im|fm|cm)$/i.test(typed) && has("tag:Title")) out.push({ key: "tag:Title~", name: tagName("Title", t), text: typed.toUpperCase(), change: textChange("tag:Title", typed.toUpperCase(), true, filter) ?? {} });
  for (const field of ["color", "result", "speeds"] as const) if (has(field)) listed(field, typed);
  for (const field of fields) if (begins(fieldName(field, t), typed) || (tagOf(field) && lower(tagOf(field) as string).startsWith(lower(typed)))) out.push({ key: `field ${field}`, text: fieldName(field, t), opens: field });
  return out;
}

/** Typed text as a name or a tournament: what more games have comes first. */
export function foundSuggestions(text: string, found: readonly { field: Field; values: readonly Count[] }[], filter: Filter, name: (field: Field) => string): Suggestion[] {
  const games = (values: readonly Count[]) => values.reduce((n, v) => n + v.games, 0);
  return [...found].sort((a, b) => games(b.values) - games(a.values)).flatMap(({ field, values }) => valueSuggestions(field, text, values, filter, name(field)));
}

/** How the backend is asked for the values of a field: without this field. */
export function valueQuery(field: Field, filter: Filter, view: View): { field: string; filter: Filter } {
  return { field: tagOf(field) ?? field, filter: without(filter, field, view) };
}
