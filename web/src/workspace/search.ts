// Fuzzy matching for the command palette.

/** Folds accents and case; the length stays the same, so that positions also hold for the original text. */
export const fold = (text: string) =>
  text
    .split("")
    .map((c) => c.normalize("NFD").toLowerCase()[0] ?? c)
    .join("");

export interface Match {
  score: number;
  /** Matched parts of the text as [start, end), for highlighting. */
  marks: [number, number][];
}

const isWord = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
const startsWord = (text: string, at: number) => isWord(text[at]) && !isWord(text[at - 1]);

/** Whole word, start of a word, inside a word: in this order. */
function direct(word: string, text: string): Match | null {
  let best: Match | null = null;
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    const end = at + word.length;
    const score = (startsWord(text, at) ? 80 : 45) + (at === 0 ? 12 : 0) + (startsWord(text, at) && !isWord(text[end]) ? 8 : 0);
    if (score > (best?.score ?? 0)) best = { score, marks: [[at, end]] };
  }
  return best;
}

/** Letters in the right order, beginning at the start of a word: "po" finds "Prepare opening". */
function scattered(word: string, text: string): Match | null {
  if (word.length < 2) return null;
  let best: Match | null = null;
  for (let start = 0; start < text.length; start++) {
    if (text[start] !== word[0] || !startsWord(text, start)) continue;
    const marks: [number, number][] = [[start, start + 1]];
    let score = 40;
    let at = start;
    for (const c of word.slice(1)) {
      // The next letter or the start of a later word; skipping letters inside words costs.
      let next = text[at + 1] === c ? at + 1 : -1;
      for (let i = at + 1; next < 0 && i < text.length; i++) if (text[i] === c && startsWord(text, i)) next = i;
      if (next < 0) {
        next = text.indexOf(c, at + 1);
        score -= 6 + (next - at);
      }
      if (next < 0) {
        score = 0;
        break;
      }
      const last = marks.at(-1);
      if (last && last[1] === next) last[1]++;
      else marks.push([next, next + 1]);
      at = next;
    }
    if (score > (best?.score ?? 0)) best = { score, marks };
  }
  return best;
}

/** Every typed word has to occur; the score is comparable between texts. */
export function match(query: string, text: string): Match | null {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const folded = fold(text);
  if (!words.length) return null;
  let score = 0;
  const marks: [number, number][] = [];
  for (const word of words) {
    const found = direct(word, folded) ?? scattered(word, folded);
    if (!found) return null;
    score += found.score;
    marks.push(...found.marks);
  }
  return { score: score / words.length - Math.min(10, text.length / 8), marks: marks.sort((a, b) => a[0] - b[0]) };
}

/** The best entries first; `extra` are further words that find an entry without being shown. */
export function rank<T extends { label: string; extra?: string }>(query: string, items: T[], limit: number): (T & { marks: Match["marks"] })[] {
  return items
    .flatMap((item) => {
      const shown = match(query, item.label);
      const hidden = item.extra ? match(query, `${item.label} ${item.extra}`) : null;
      if (shown && shown.score >= (hidden?.score ?? 0) - 15) return [{ item, score: shown.score, marks: shown.marks }];
      return hidden ? [{ item, score: hidden.score - 15, marks: [] }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ item, marks }) => ({ ...item, marks }));
}

const OPENINGS: Record<string, string> = {
  abtausch: "exchange",
  aljechin: "alekhine",
  damenbauern: "queen's pawn",
  dameninder: "queen's indian",
  damenindisch: "queen's indian",
  damengambit: "queen's gambit",
  drachen: "dragon",
  englisch: "english",
  franzosisch: "french",
  geschlossen: "closed",
  grunfeld: "grunfeld",
  hollandisch: "dutch",
  italienisch: "italian",
  katalanisch: "catalan",
  konigsgambit: "king's gambit",
  konigsinder: "king's indian",
  konigsindisch: "king's indian",
  londoner: "london",
  marokkanisch: "moroccan",
  nimzoindisch: "nimzo-indian",
  russisch: "petrov",
  schottisch: "scotch",
  sizilianisch: "sicilian",
  skandinavisch: "scandinavian",
  slawisch: "slav",
  spanisch: "ruy lopez",
  ungarisch: "hungarian",
  vierspringer: "four knights",
  vorstoss: "advance",
  wiener: "vienna",
  wolga: "benko",
  zweispringer: "two knights",
};
const KEPT = new Set(["variante", "verteidigung", "eroffnung", "partie", "spiel", "system", "angriff"]);

/** The opening names of the backend are English; this lets German ones find them, also half-typed. */
export function englishOpening(query: string): string {
  return query
    .split(/\s+/)
    .flatMap((word) => {
      const plain = fold(word).replaceAll("ß", "ss");
      if (KEPT.has(plain)) return [];
      if (plain.length < 4) return [word];
      const known = Object.keys(OPENINGS).find((name) => name.startsWith(plain) || plain.startsWith(name));
      return [known ? (OPENINGS[known] as string) : word];
    })
    .join(" ");
}

/** Database names are "Carlsen, Magnus"; the backend searches one part, so the longest word goes there. */
export const longestWord = (query: string) =>
  query
    .split(/[\s,–-]+/)
    .filter((w) => !/^\d+$/.test(w))
    .reduce((a, b) => (b.length > a.length ? b : a), "");

/** Keeps the entries in which every typed word starts a word. */
export function containsWords(query: string, text: string): boolean {
  const words = fold(text).split(/[^\p{L}\p{N}]+/u);
  return fold(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .every((q) => words.some((w) => w.startsWith(q)));
}

/** Cuts a text into plain and highlighted parts. */
export function highlight(text: string, marks: Match["marks"]): { text: string; hit: boolean }[] {
  const parts: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [start, end] of marks) {
    if (end <= at) continue;
    const from = Math.max(at, start);
    if (from > at) parts.push({ text: text.slice(at, from), hit: false });
    parts.push({ text: text.slice(from, end), hit: true });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), hit: false });
  return parts;
}
