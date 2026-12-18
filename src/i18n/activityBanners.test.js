import assert from "node:assert/strict";
import test from "node:test";

import { ACTIVITY_BANNERS } from "./activityBanners.js";

const LOCALES = ["en", "fr", "es", "zh", "ar", "pt", "hi", "bn", "id", "ur", "ru", "ja", "mr", "vi", "de"];

function placeholders(text) {
  return [...String(text).matchAll(/\{([a-z]+)\}/gi)].map((match) => match[1]).sort();
}

test("activity banner text exists for all 15 locales with the English keys", () => {
  assert.deepEqual(Object.keys(ACTIVITY_BANNERS).sort(), [...LOCALES].sort());
  const english = Object.keys(ACTIVITY_BANNERS.en).sort();
  for (const locale of LOCALES) assert.deepEqual(Object.keys(ACTIVITY_BANNERS[locale]).sort(), english, locale);
});

test("every translation keeps the English placeholders and is not empty", () => {
  for (const [key, english] of Object.entries(ACTIVITY_BANNERS.en)) {
    for (const locale of LOCALES) {
      const text = ACTIVITY_BANNERS[locale][key];
      assert.ok(String(text).trim(), `${locale}.${key} is empty`);
      assert.deepEqual(placeholders(text), placeholders(english), `${locale}.${key}`);
    }
  }
});
