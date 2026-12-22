import assert from "node:assert/strict";
import test from "node:test";

import { URRIDE_DROPOFF_CODE } from "./urrideDropoffCode.js";

const LOCALES = ["en", "fr", "es", "zh", "ar", "pt", "hi", "bn", "id", "ur", "ru", "ja", "mr", "vi", "de"];
const placeholders = (text) => (String(text).match(/\{[A-Za-z0-9_]+\}/g) || []).sort();

test("every locale carries every drop-off code key with the same placeholders", () => {
  assert.deepEqual(Object.keys(URRIDE_DROPOFF_CODE).sort(), [...LOCALES].sort());
  const english = URRIDE_DROPOFF_CODE.en;
  assert.equal(Object.keys(english).length, 8);
  for (const locale of LOCALES) {
    const entries = URRIDE_DROPOFF_CODE[locale];
    assert.deepEqual(Object.keys(entries).sort(), Object.keys(english).sort(), locale);
    for (const [key, value] of Object.entries(english)) {
      assert.equal(typeof entries[key], "string", `${locale}.${key}`);
      assert.ok(entries[key].trim(), `${locale}.${key} is empty`);
      assert.deepEqual(placeholders(entries[key]), placeholders(value), `${locale}.${key} placeholders`);
    }
  }
});

test("translations are translated, not copied from English", () => {
  const english = URRIDE_DROPOFF_CODE.en;
  for (const locale of LOCALES.filter((code) => code !== "en")) {
    const copied = Object.keys(english).filter((key) => URRIDE_DROPOFF_CODE[locale][key] === english[key] && english[key].length > 12);
    assert.deepEqual(copied, [], `${locale} copies English`);
  }
});
