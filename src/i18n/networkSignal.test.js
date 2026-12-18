import assert from "node:assert/strict";
import test from "node:test";

import { NETWORK_SIGNAL } from "./networkSignal.js";
import { NETWORK_LEVELS } from "../Backend/services/networkQuality.js";

const LOCALES = ["en", "fr", "es", "zh", "ar", "pt", "hi", "bn", "id", "ur", "ru", "ja", "mr", "vi", "de"];

function flatten(value, prefix = "") {
  return Object.entries(value).reduce((all, [key, item]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof item === "string" ? { ...all, [path]: item } : { ...all, ...flatten(item, path) };
  }, {});
}

const placeholders = (text) => (text.match(/\{\w+\}/g) || []).sort();

test("every language carries every network signal key with the same placeholders", () => {
  assert.deepEqual(Object.keys(NETWORK_SIGNAL).sort(), [...LOCALES].sort());
  const english = flatten(NETWORK_SIGNAL.en);
  for (const locale of LOCALES) {
    const entries = flatten(NETWORK_SIGNAL[locale]);
    assert.deepEqual(Object.keys(entries).sort(), Object.keys(english).sort(), locale);
    for (const [key, text] of Object.entries(entries)) {
      assert.ok(text.trim(), `${locale} ${key}`);
      assert.deepEqual(placeholders(text), placeholders(english[key]), `${locale} ${key}`);
    }
  }
});

test("every level the signal can show has a word, a title and a line", () => {
  for (const level of [...NETWORK_LEVELS, "checking"]) {
    assert.ok(NETWORK_SIGNAL.en[level]?.label && NETWORK_SIGNAL.en[level].title && NETWORK_SIGNAL.en[level].body, level);
  }
});

test("network signal translations are translated, not copied from English", () => {
  const english = flatten(NETWORK_SIGNAL.en);
  for (const locale of LOCALES.filter((code) => code !== "en")) {
    const entries = flatten(NETWORK_SIGNAL[locale]);
    const copied = Object.keys(english).filter((key) => entries[key] === english[key] && english[key].length > 12);
    assert.deepEqual(copied, [], `${locale} copies English`);
  }
});
