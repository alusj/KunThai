import assert from "node:assert/strict";
import test from "node:test";

import { PRELAUNCH_FIXES } from "./prelaunchFixes.js";

const LOCALES = ["en", "fr", "es", "zh", "ar", "pt", "hi", "bn", "id", "ur", "ru", "ja", "mr", "vi", "de"];
const placeholders = (text) => (String(text).match(/\{[A-Za-z0-9_]+\}/g) || []).sort();

test("every locale carries every key with the same placeholders", () => {
  assert.deepEqual(Object.keys(PRELAUNCH_FIXES).sort(), [...LOCALES].sort());
  const english = PRELAUNCH_FIXES.en;
  for (const locale of LOCALES) {
    assert.deepEqual(Object.keys(PRELAUNCH_FIXES[locale]).sort(), Object.keys(english).sort(), locale);
    for (const [key, value] of Object.entries(english)) {
      assert.ok(PRELAUNCH_FIXES[locale][key].trim(), `${locale}.${key}`);
      assert.deepEqual(placeholders(PRELAUNCH_FIXES[locale][key]), placeholders(value), `${locale}.${key}`);
    }
  }
});
