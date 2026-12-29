import common from "../locales/en/common.json";
import workspace from "../locales/en/workspace.json";
import board from "../locales/en/board.json";
import engine from "../locales/en/engine.json";
import explorer from "../locales/en/explorer.json";
import games from "../locales/en/games.json";
import filter from "../locales/en/filter.json";
import training from "../locales/en/training.json";
import repertoire from "../locales/en/repertoire.json";
import levels from "../locales/en/levels.json";
import pitfalls from "../locales/en/pitfalls.json";
import pitfallsBook from "../locales/en/pitfallsBook.json";
import pitfallsGame from "../locales/en/pitfallsGame.json";
import players from "../locales/en/players.json";
import player from "../locales/en/player.json";
import playerExplorer from "../locales/en/playerExplorer.json";
import playerOnline from "../locales/en/playerOnline.json";
import playerLookup from "../locales/en/playerLookup.json";
import dialogs from "../locales/en/dialogs.json";
import palette from "../locales/en/palette.json";
import atlas from "../locales/en/atlas.json";
import events from "../locales/en/events.json";
import play from "../locales/en/play.json";
import report from "../locales/en/report.json";
import cloud from "../locales/en/cloud.json";
import { createStore } from "./store";

const en = { ...common, ...workspace, ...board, ...engine, ...explorer, ...games, ...filter, ...training, ...repertoire, ...levels, ...pitfalls, ...pitfallsBook, ...pitfallsGame, ...players, ...player, ...playerExplorer, ...playerOnline, ...playerLookup, ...dialogs, ...palette, ...atlas, ...events, ...play, ...report, ...cloud };

// Adding a language means adding one folder next to "en"; its "common.language" entry is the name shown in the menu.
const files = import.meta.glob<Record<string, string>>("../locales/*/*.json", { eager: true, import: "default" });
export const languages: Record<string, Record<string, string>> = {};
for (const [path, texts] of Object.entries(files)) {
  const code = path.split("/").at(-2) as string;
  languages[code] = { ...languages[code], ...texts };
}

export type Key = keyof typeof en;
type Vars = Record<string, string | number>;

const store = createStore({ language: "en" });
export const setLanguage = (language: string) => {
  if (!languages[language]) return;
  document.documentElement.lang = language;
  store.set({ language });
};
export const currentLanguage = () => store.get().language;

export function translate(language: string, key: Key, vars: Vars = {}): string {
  const text = languages[language]?.[key] ?? (en as Record<string, string>)[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = vars[name];
    return typeof value === "number" ? value.toLocaleString(language) : (value ?? "");
  });
}

/** For code outside of components, such as notices. */
export const text = (key: Key, vars?: Vars) => translate(store.get().language, key, vars);

export function useI18n() {
  const language = store.use((s) => s.language);
  return {
    language,
    t: (key: Key, vars?: Vars) => translate(language, key, vars),
    num: (n: number) => n.toLocaleString(language),
    compact: (n: number) => n.toLocaleString(language, { notation: "compact", maximumFractionDigits: 1 }),
    percent: (part: number, total: number) => (total ? Math.round((part / total) * 100) : 0),
    date: (iso: string) => {
      const [y, m, d] = iso.split("-").map(Number);
      if (!y) return "";
      if (!m) return String(y);
      const options: Intl.DateTimeFormatOptions = d ? { dateStyle: "medium" } : { year: "numeric", month: "short" };
      return new Date(y, m - 1, d ?? 1).toLocaleDateString(language, options);
    },
  };
}
