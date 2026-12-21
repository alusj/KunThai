import assert from "node:assert/strict";
import test from "node:test";

import { PRODUCT_REQUESTS } from "./productRequests.js";

const LOCALES = ["en", "fr", "es", "zh", "ar", "pt", "hi", "bn", "id", "ur", "ru", "ja", "mr", "vi", "de"];
const placeholders = (text) => (String(text).match(/\{[A-Za-z0-9_]+\}/g) || []).sort();

test("every locale carries every key with the same placeholders", () => {
  assert.deepEqual(Object.keys(PRODUCT_REQUESTS).sort(), [...LOCALES].sort());
  const english = PRODUCT_REQUESTS.en;
  for (const locale of LOCALES) {
    assert.deepEqual(Object.keys(PRODUCT_REQUESTS[locale]).sort(), Object.keys(english).sort(), locale);
    for (const [key, value] of Object.entries(english)) {
      assert.ok(PRODUCT_REQUESTS[locale][key].trim(), `${locale}.${key}`);
      assert.deepEqual(placeholders(PRODUCT_REQUESTS[locale][key]), placeholders(value), `${locale}.${key}`);
    }
  }
});
