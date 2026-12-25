import assert from "node:assert/strict";
import test from "node:test";

import { BADGE_REMOVAL } from "./badgeRemoval.js";

const LOCALES = ["en", "fr", "es", "zh", "ar", "pt", "hi", "bn", "id", "ur", "ru", "ja", "mr", "vi", "de"];
const placeholders = (text) => (text.match(/\{[A-Za-z0-9_]+\}/g) || []).sort();

test("every locale carries the same badge-removal keys and placeholders", () => {
  assert.deepEqual(Object.keys(BADGE_REMOVAL).sort(), [...LOCALES].sort());
  const english = BADGE_REMOVAL.en;
  for (const locale of LOCALES) {
    const section = BADGE_REMOVAL[locale];
    assert.deepEqual(Object.keys(section).sort(), Object.keys(english).sort(), `${locale} keys`);
    for (const [key, value] of Object.entries(english)) {
      assert.ok(String(section[key] || "").trim(), `${locale}.${key} is empty`);
      assert.deepEqual(placeholders(section[key]), placeholders(value), `${locale}.${key} placeholders`);
    }
  }
});
