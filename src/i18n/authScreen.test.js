import assert from "node:assert/strict";
import test from "node:test";

import { AUTH_SCREEN } from "./authScreen.js";

const LOCALES = ["en", "fr", "es", "zh", "ar", "pt", "hi", "bn", "id", "ur", "ru", "ja", "mr", "vi", "de"];

test("the sign-in and sign-up screen words exist in every language", () => {
  const keys = Object.keys(AUTH_SCREEN.en).sort();
  assert.deepEqual(Object.keys(AUTH_SCREEN).sort(), [...LOCALES].sort());
  for (const locale of LOCALES) {
    assert.deepEqual(Object.keys(AUTH_SCREEN[locale]).sort(), keys, locale);
    for (const value of Object.values(AUTH_SCREEN[locale])) assert.ok(value.trim(), locale);
    assert.match(AUTH_SCREEN[locale].countryNoMatch, /\{query\}/, locale);
    assert.match(AUTH_SCREEN[locale].newHere, /KunThai/, `${locale} keeps the name KunThai`);
    assert.match(AUTH_SCREEN[locale].signInTitle, /KunThai/, `${locale} keeps the name KunThai`);
  }
});
