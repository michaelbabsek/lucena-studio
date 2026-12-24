import { expect, it } from "vitest";
import { languages, translate } from "./i18n";

const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

it.each(Object.keys(languages))("language %s is complete", (code) => {
  const en = languages.en!;
  const texts = languages[code]!;
  expect(Object.keys(texts).sort()).toEqual(Object.keys(en).sort());
  for (const [key, text] of Object.entries(en)) expect([key, holes(texts[key]!)]).toEqual([key, holes(text)]);
});

it("formats numbers for the language", () => {
  expect(translate("en", "common.total", { count: 1284 })).toBe("1,284 games");
  expect(translate("de", "common.total", { count: 1284 })).toBe("1.284 Partien");
});
