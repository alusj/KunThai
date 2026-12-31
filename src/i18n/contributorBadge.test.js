import assert from "node:assert/strict";
import test from "node:test";

import { CONTRIBUTOR_BADGE } from "./contributorBadge.js";

const LOCALES = ["en", "fr", "es", "zh", "ar", "pt", "hi", "bn", "id", "ur", "ru", "ja", "mr", "vi", "de"];
const placeholders = (text) => (text.match(/\{[A-Za-z0-9_]+\}/g) || []).sort();

test("every locale carries the same Contributor badge words and placeholders", () => {
  assert.deepEqual(Object.keys(CONTRIBUTOR_BADGE).sort(), [...LOCALES].sort());
  const english = CONTRIBUTOR_BADGE.en;
  for (const locale of LOCALES) {
    const section = CONTRIBUTOR_BADGE[locale];
    assert.deepEqual(Object.keys(section).sort(), Object.keys(english).sort(), `${locale} keys`);
    for (const [key, value] of Object.entries(english)) {
      assert.ok(String(section[key] || "").trim(), `${locale}.${key} is empty`);
      assert.deepEqual(placeholders(section[key]), placeholders(value), `${locale}.${key} placeholders`);
    }
  }
});
