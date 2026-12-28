// Names of what a filter is made of, for its chips and lists.
import type { Speed } from "@/lib/api";
import type { Key } from "@/lib/i18n";

export type Translate = (key: Key, vars?: Record<string, string | number>) => string;

export const SPEEDS: readonly Speed[] = ["classical", "rapid", "blitz", "bullet", "correspondence"];
export const speedName = (speed: Speed, t: Translate) => t(`filter.speed.${speed}`);

/** Headers with a translated name, the useful ones first. */
export const TAGS = ["Round", "Title", "Site", "Team", "Annotator", "Termination", "Opening", "Variation", "Board", "Section", "Stage", "EventDate", "EventType", "TimeControl", "StudyName", "ChapterName", "FideId"] as const;
type Known = (typeof TAGS)[number];
/** All others go by the name they have in the PGN. */
export const tagName = (tag: string, t: Translate) => (TAGS.includes(tag as Known) ? t(`filter.tag.${tag as Known}`) : tag);

/** A name without the quotes that ask for exactly it; of several spellings the first one. */
export function plain(value: string): string {
  const names = value.split(";").map((n) => n.trim()).filter(Boolean);
  if (names.length > 1 && names.every((n) => /^".*"$/.test(n))) return `${names[0]?.slice(1, -1)} +${names.length - 1}`;
  return value.trim().replace(/^"(.+)"$/, "$1");
}
