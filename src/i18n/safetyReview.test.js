import assert from "node:assert/strict";
import test from "node:test";

import { SAFETY_REVIEW } from "./safetyReview.js";

const LOCALES = ["en", "fr", "es", "zh", "ar", "pt", "hi", "bn", "id", "ur", "ru", "ja", "mr", "vi", "de"];
const placeholders = (text) => (text.match(/\{[a-z]+\}/g) || []).sort();

test("safety review copy carries the same keys and placeholders in every language", () => {
  const keys = Object.keys(SAFETY_REVIEW.en).sort();
  assert.deepEqual(Object.keys(SAFETY_REVIEW).sort(), [...LOCALES].sort());
  for (const locale of LOCALES) {
    assert.deepEqual(Object.keys(SAFETY_REVIEW[locale]).sort(), keys, locale);
    for (const key of keys) {
      assert.ok(SAFETY_REVIEW[locale][key].trim(), `${locale}.${key}`);
      assert.deepEqual(placeholders(SAFETY_REVIEW[locale][key]), placeholders(SAFETY_REVIEW.en[key]), `${locale}.${key}`);
    }
  }
});
