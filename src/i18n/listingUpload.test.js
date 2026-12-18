import assert from "node:assert/strict";
import test from "node:test";

import { LISTING_UPLOAD } from "./listingUpload.js";

const LOCALES = ["en", "fr", "es", "zh", "ar", "pt", "hi", "bn", "id", "ur", "ru", "ja", "mr", "vi", "de"];

test("hide progress carries the same keys in every language", () => {
  const keys = Object.keys(LISTING_UPLOAD.en).sort();
  assert.deepEqual(Object.keys(LISTING_UPLOAD).sort(), [...LOCALES].sort());
  for (const locale of LOCALES) {
    assert.deepEqual(Object.keys(LISTING_UPLOAD[locale]).sort(), keys, locale);
    for (const key of keys) assert.ok(LISTING_UPLOAD[locale][key].trim(), `${locale}.${key}`);
  }
});
