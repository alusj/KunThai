import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { TRIP_REMINDERS } from "./tripReminders.js";

const LOCALES = ["en", "fr", "es", "ar", "zh", "pt", "hi", "bn", "id", "ur", "ru", "ja", "mr", "vi", "de"];
const SRC = fileURLToPath(new URL("../", import.meta.url));
const MIGRATION = fileURLToPath(new URL("../../supabase/migrations/20261209150700_urride_scheduled_trip_reminders.sql", import.meta.url));

function flatten(node, prefix = "") {
  return Object.entries(node).flatMap(([name, value]) => {
    const key = prefix ? `${prefix}.${name}` : name;
    return typeof value === "string" ? [[key, value]] : flatten(value, key);
  });
}

const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
const english = new Map(flatten(TRIP_REMINDERS.en));

test("every language has every string, with the same placeholders", () => {
  assert.deepEqual(Object.keys(TRIP_REMINDERS).sort(), [...LOCALES].sort());
  for (const locale of LOCALES) {
    const strings = new Map(flatten(TRIP_REMINDERS[locale]));
    assert.deepEqual([...strings.keys()].sort(), [...english.keys()].sort(), locale);
    for (const [key, value] of strings) {
      assert.ok(value.trim(), `${locale}.${key} is empty`);
      assert.deepEqual(placeholders(value), placeholders(english.get(key)), `${locale}.${key}`);
    }
  }
});

test("the English server texts are what the database writes", () => {
  const sql = readFileSync(MIGRATION, "utf8");
  const serverTexts = [
    ...flatten(TRIP_REMINDERS.en.server).map(([, value]) => value),
    TRIP_REMINDERS.en.pa.onTheWay,
    TRIP_REMINDERS.en.pa.notConfirmedTitle,
    TRIP_REMINDERS.en.pa.notAnsweredTitle,
  ];
  for (const text of serverTexts) {
    // Each literal piece between placeholders appears in the SQL (quotes doubled).
    for (const piece of text.split(/\{\w+\}/).filter((part) => part.trim())) {
      assert.ok(sql.includes(piece.replace(/'/g, "''")), `missing in SQL: ${JSON.stringify(piece)} (from "${text}")`);
    }
  }
});

test("every tripReminders key the app uses exists", () => {
  const files = [];
  (function walk(dir) {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(jsx?)$/.test(name) && !name.endsWith(".test.js")) files.push(full);
    }
  })(SRC);
  const used = new Set();
  for (const file of files) {
    for (const match of readFileSync(file, "utf8").matchAll(/["'`]tripReminders\.([\w.]+)["'`]/g)) used.add(match[1]);
  }
  assert.ok(used.size > 10, "expected the app to use the strings");
  for (const key of used) assert.ok(english.has(key), `unknown key tripReminders.${key}`);
});
