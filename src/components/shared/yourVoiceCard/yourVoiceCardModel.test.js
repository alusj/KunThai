import assert from "node:assert/strict";
import test from "node:test";

import { countOpening, markYourVoiceCardRead } from "./yourVoiceCardModel.js";

function memoryStorage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
const MINUTE = 60_000;

test("the Your Voice card is due from the second opening until it was read", () => {
  const storage = memoryStorage();
  assert.equal(countOpening(storage, "a", 0 + MINUTE), false);
  // The app starting again within a minute is the same opening.
  assert.equal(countOpening(storage, "a", MINUTE + 20_000), false);
  assert.equal(countOpening(storage, "a", 30 * MINUTE), true);
  assert.equal(countOpening(storage, "a", 30 * MINUTE + 5_000), true);
  // Not read (a ride was on, the phone closed the app): it is still due.
  assert.equal(countOpening(storage, "a", 90 * MINUTE), true);
  markYourVoiceCardRead(storage, "a");
  assert.equal(countOpening(storage, "a", 200 * MINUTE), false);
});

test("each account has its own, and nothing happens without an account or storage", () => {
  const storage = memoryStorage();
  countOpening(storage, "a", MINUTE);
  assert.equal(countOpening(storage, "a", 9 * MINUTE), true);
  assert.equal(countOpening(storage, "b", 9 * MINUTE), false);
  assert.equal(countOpening(storage, "", 9 * MINUTE), false);
  assert.equal(countOpening(null, "a", 9 * MINUTE), false);
});
