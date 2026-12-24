import { expect, it } from "vitest";
import en from "../locales/en.json";
import { languages, translate } from "./i18n";

const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

it.each(Object.keys(languages))("language %s is complete", (code) => {
  const texts = languages[code]!;
  expect(Object.keys(texts).sort()).toEqual(Object.keys(en).sort());
  for (const [key, text] of Object.entries(en)) expect([key, holes(texts[key]!)]).toEqual([key, holes(text)]);
});

it("formats numbers for the language", () => {
  expect(translate("en", "games.total", { count: 1284 })).toContain("1,284");
  expect(translate("de", "games.total", { count: 1284 })).toContain("1.284");
});
