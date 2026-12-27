import assert from "node:assert/strict";
import test from "node:test";

import { consentStorageKey, readSignedInUserId } from "./aiConsentOwner.js";

function memoryStorage(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    get length() { return map.size; },
    key: (index) => Array.from(map.keys())[index] ?? null,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
  };
}

test("each account keeps its own KAI permission on a shared phone", () => {
  assert.notEqual(consentStorageKey("alice"), consentStorageKey("bob"));
  assert.equal(consentStorageKey(""), consentStorageKey(null));
  assert.ok(!consentStorageKey("alice").endsWith("v1"));
});

test("the signed-in account is read from the saved Supabase session", () => {
  const storage = memoryStorage({
    "kunthai.ai.consent.v1": "granted",
    "sb-abc-auth-token": JSON.stringify({ access_token: "t", user: { id: "user-1" } }),
  });
  assert.equal(readSignedInUserId(storage), "user-1");
  assert.equal(readSignedInUserId(memoryStorage({})), "");
  assert.equal(readSignedInUserId(memoryStorage({ "sb-abc-auth-token": "not json" })), "");
  assert.equal(readSignedInUserId(null), "");
});
