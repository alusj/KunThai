import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { PARCEL_KINDS, PARCEL_SIZES } from "../components/services/deliveryBooking.js";
import { CARRY_WAYS } from "../components/services/deliverySetup.js";
import { URRIDE_DELIVERY } from "./urrideDelivery.js";

const LOCALES = ["en", "fr", "es", "zh", "ar", "pt", "hi", "bn", "id", "ur", "ru", "ja", "mr", "vi", "de"];
const placeholders = (text) => (String(text).match(/\{[A-Za-z0-9_]+\}/g) || []).sort();

function flatten(node, prefix = "", result = {}) {
  for (const [key, value] of Object.entries(node)) {
    const at = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object") flatten(value, at, result);
    else result[at] = value;
  }
  return result;
}

test("every locale carries every delivery key with the same placeholders", () => {
  assert.deepEqual(Object.keys(URRIDE_DELIVERY).sort(), [...LOCALES].sort());
  const english = flatten(URRIDE_DELIVERY.en);
  for (const locale of LOCALES) {
    const entries = flatten(URRIDE_DELIVERY[locale]);
    assert.deepEqual(Object.keys(entries).sort(), Object.keys(english).sort(), locale);
    for (const [key, value] of Object.entries(english)) {
      assert.ok(String(entries[key]).trim(), `${locale}.${key} is empty`);
      assert.deepEqual(placeholders(entries[key]), placeholders(value), `${locale}.${key} placeholders`);
    }
  }
});

test("translations are translated, not copied from English", () => {
  const english = flatten(URRIDE_DELIVERY.en);
  for (const locale of LOCALES.filter((code) => code !== "en")) {
    const entries = flatten(URRIDE_DELIVERY[locale]);
    const copied = Object.keys(english).filter((key) => entries[key] === english[key] && english[key].length > 12);
    assert.deepEqual(copied, [], `${locale} copies English`);
  }
});

test("every delivery text the screens ask for exists, and none is left over", () => {
  const english = flatten(URRIDE_DELIVERY.en);
  const used = new Set([
    ...PARCEL_KINDS.map((kind) => `kinds.${kind}`),
    ...PARCEL_SIZES.flatMap((size) => [`sizes.${size}`, `sizes.${size}Hint`]),
    ...Object.values(CARRY_WAYS).flat().map((way) => `setup.ways.${way}`),
    ...["bike", "tricycle", "van"].flatMap((vehicle) => [`setup.storage.${vehicle}`, `setup.photo.${vehicle}`]),
    ...["code1", "code2", "code3"],
    ...["pickup", "handName", "yourName", "handPhone", "yourPhone", "what", "describe", "size", "receiverName", "receiverPhone", "dropoff"].map((key) => `need.${key}`),
    ...["jobs", "storage", "photo", "carry", "items", "load", "agree"].map((key) => `setup.need.${key}`),
  ]);
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(at);
      else if (/\.jsx?$/.test(entry.name) && !entry.name.endsWith(".test.js")) {
        for (const match of fs.readFileSync(at, "utf8").matchAll(/["'`]urrideDelivery\.([A-Za-z0-9.]+)["'`]/g)) used.add(match[1]);
      }
    }
  };
  walk(path.resolve(import.meta.dirname, "../components/transport"));
  assert.deepEqual([...used].filter((key) => !(key in english)).sort(), [], "missing");
  assert.deepEqual(Object.keys(english).filter((key) => !used.has(key)).sort(), [], "unused");
});
