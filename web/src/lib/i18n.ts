import en from "../locales/en.json";
import { createStore } from "./store";

// Adding a language means adding one file next to en.json; its "language" entry is the name shown in the menu.
const files = import.meta.glob<Record<string, string>>("../locales/*.json", { eager: true, import: "default" });
export const languages = Object.fromEntries(
  Object.entries(files).map(([path, texts]) => [path.replace(/^.*\/|\.json$/g, ""), texts]),
);

export type Key = keyof typeof en;
type Vars = Record<string, string | number>;

const store = createStore({ language: "en" });
export const setLanguage = (language: string) => {
  if (!languages[language]) return;
  document.documentElement.lang = language;
  store.set({ language });
};

export function translate(language: string, key: Key, vars: Vars = {}): string {
  const text = languages[language]?.[key] ?? en[key];
  return text.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = vars[name];
    return typeof value === "number" ? value.toLocaleString(language) : (value ?? "");
  });
}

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
