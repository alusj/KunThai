import assert from "node:assert/strict";
import test from "node:test";

import { HIDE_ALL_DIRECTIONS, writeSeenDirections } from "./directionCards/directionCardModel.js";
import { isNewAccount, markSlideKnown, needsSlideHint, needsYourVoiceIntro } from "./newUserTips.js";

const now = Date.parse("2026-12-25T12:00:00Z");
const fresh = "2026-12-24T12:00:00Z";
const old = "2026-11-01T12:00:00Z";

function memoryStorage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

test("only a new account is introduced to the app", () => {
  assert.equal(isNewAccount(fresh, now), true);
  assert.equal(isNewAccount(old, now), false);
  assert.equal(isNewAccount("", now), false);
  assert.equal(needsSlideHint({ storage: memoryStorage(), userId: "a", createdAt: old, touch: true, now }), false);
});

test("the slide hint comes once, on a touch screen, for each account", () => {
  const storage = memoryStorage();
  const ask = (userId, touch = true) => needsSlideHint({ storage, userId, createdAt: fresh, touch, now });
  assert.equal(ask("a"), true);
  assert.equal(ask("a", false), false);
  assert.equal(ask(""), false);
  markSlideKnown(storage, "a");
  assert.equal(ask("a"), false);
  assert.equal(ask("b"), true);
});

test("Your Voice introduces itself once, only where screenshots are noticed", () => {
  const storage = memoryStorage();
  const ask = (screenshots = true) => needsYourVoiceIntro({ storage, userId: "a", createdAt: fresh, screenshots, now });
  assert.equal(ask(false), false);
  assert.equal(ask(), true);
  writeSeenDirections(storage, "a", new Set(["your-voice"]));
  assert.equal(ask(), false);
});

test("Hide all tips keeps both away", () => {
  const storage = memoryStorage();
  writeSeenDirections(storage, "a", new Set([HIDE_ALL_DIRECTIONS]));
  assert.equal(needsSlideHint({ storage, userId: "a", createdAt: fresh, touch: true, now }), false);
  assert.equal(needsYourVoiceIntro({ storage, userId: "a", createdAt: fresh, screenshots: true, now }), false);
});
