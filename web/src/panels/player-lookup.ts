// From a name anywhere in the program to the windows of the player: whose name it is, and what happens if that is not clear.
import { fail } from "@/lib/actions";
import { translate, languages } from "@/lib/i18n";
import { ONLINE, type Person, type Who, people, personOf, samePerson } from "@/lib/people";
import { showPlayers } from "@/workspace/shortcuts";
import { type Found, findPeople } from "./player-api";
import { openPlayer } from "./player-open";

const plain = (name: string) => name.trim().toLowerCase();

// Alone or with a version or strength behind it: "Maia, Rui" is a person. "Fry 0.2.0" is none either.
const ENGINE = /^(stockfish|maia\d*|lc0|lczero|leela( chess zero)?|leela zero|alphazero|komodo( dragon)?|houdini|rybka|lichess ai|computer)([\s.-]*(level\s*)?[\d(].*)?$/;
const NOBODY = new Set(["", "?", "nn", "n.n.", "n n", "unknown", "anonymous", "white", "black"]);

/** Whether a name stands for a person: not for an engine, for a side or for nobody. */
export function realName(name: string): boolean {
  const it = plain(name);
  if (NOBODY.has(it) || !/\p{L}/u.test(it) || ENGINE.test(it) || /\d\.\d/.test(it)) return false;
  return !Object.keys(languages).some((l) => (["common.white", "common.black", "play.you"] as const).some((key) => plain(translate(l, key)) === it));
}

/** The person with exactly this name, if it can only be one. Names that the user has connected are one person. */
export function theOnly(name: string, found: readonly Found[], list: Person[] = people.get().list): Who | undefined {
  const all: Who[] = [];
  for (const { who } of found) {
    if (plain(who.name) !== plain(name)) continue;
    const person = personOf([who], list)?.who ?? [who];
    if (!all.some((other) => samePerson(other, person))) all.push(person);
  }
  return all.length === 1 ? all[0] : undefined;
}

let latest = 0;
/**
 * Opens the player behind a name. `source` is the database of the game it stands in. Without one all databases are
 * asked, and if several people fit, the search opens with the name instead of a guess.
 */
export async function lookUp(name: string, source?: string) {
  const mine = ++latest;
  if (source && source !== ONLINE) return openPlayer([{ source, name: name.trim() }]);
  try {
    const found = await findPeople(name.trim(), 50);
    // Another name was clicked in the meantime.
    if (mine !== latest) return;
    const who = theOnly(name, source ? found.filter((f) => f.who.source === source) : found);
    if (who) openPlayer(who);
    // The opponents of a fetched account are not in the search, but they do have games there.
    else if (source) openPlayer([{ source, name: name.trim() }]);
    else showPlayers(name.trim());
  } catch (e) {
    fail(e);
  }
}
