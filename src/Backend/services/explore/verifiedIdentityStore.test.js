import assert from "node:assert/strict";
import test from "node:test";

import {
  STORE_MAX_AGE_MS,
  STORE_MAX_ENTRIES,
  VERIFIED_IDENTITY_STORE_KEY,
  clearStoredIdentities,
  readStoredIdentities,
  writeStoredIdentities,
} from "./verifiedIdentityStore.js";

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    map,
  };
}

const ID_A = "a0000000-0000-0000-0000-00000000000a";
const ID_B = "b0000000-0000-0000-0000-00000000000b";
const business = { userId: ID_A, category: "business", showProfessional: true, displayPosition: "CEO & Founder", displayInstitution: "KAFT LTD SL" };
const standard = { userId: ID_B, category: "standard" };

test("a verified identity saved on the phone is read back after a restart", () => {
  const storage = memoryStorage();
  const now = 1_000_000;
  writeStoredIdentities(new Map([[ID_A, { value: business, savedAt: now }], [ID_B, { value: standard, savedAt: now }]]), { storage, now });
  const read = readStoredIdentities({ storage, now: now + 60_000 });
  assert.equal(read.size, 2);
  assert.deepEqual(read.get(ID_A).value, business);
  assert.equal(read.get(ID_B).value.category, "standard");
});

test("not-verified and damaged entries are never saved or read", () => {
  const storage = memoryStorage();
  writeStoredIdentities(new Map([[ID_A, { value: null, savedAt: 1 }], [ID_B, { value: { category: null }, savedAt: 1 }]]), { storage, now: 1 });
  assert.equal(readStoredIdentities({ storage, now: 1 }).size, 0);
  storage.setItem(VERIFIED_IDENTITY_STORE_KEY, "{not json");
  assert.equal(readStoredIdentities({ storage }).size, 0);
  storage.setItem(VERIFIED_IDENTITY_STORE_KEY, JSON.stringify({ entries: [[ID_A, business, "x"], ["", business, 1], [ID_B]] }));
  assert.equal(readStoredIdentities({ storage, now: 1 }).size, 0);
});

test("copies older than the age limit are dropped", () => {
  const storage = memoryStorage();
  const now = STORE_MAX_AGE_MS * 3;
  writeStoredIdentities(new Map([[ID_A, { value: business, savedAt: now }]]), { storage, now });
  assert.equal(readStoredIdentities({ storage, now: now + STORE_MAX_AGE_MS + 1 }).size, 0);
});

test("only the most recently confirmed entries are kept", () => {
  const storage = memoryStorage();
  const stored = new Map();
  for (let index = 0; index < STORE_MAX_ENTRIES + 10; index += 1) {
    stored.set(`id-${index}`, { value: standard, savedAt: 1000 + index });
  }
  writeStoredIdentities(stored, { storage, now: 2000 });
  const read = readStoredIdentities({ storage, now: 2000 });
  assert.equal(read.size, STORE_MAX_ENTRIES);
  assert.ok(read.has(`id-${STORE_MAX_ENTRIES + 9}`));
  assert.ok(!read.has("id-0"));
});

test("missing or failing storage never throws", () => {
  assert.equal(readStoredIdentities({ storage: null }).size, 0);
  writeStoredIdentities(new Map([[ID_A, { value: business, savedAt: 1 }]]), { storage: null });
  const broken = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("full"); }, removeItem() { throw new Error("blocked"); } };
  assert.equal(readStoredIdentities({ storage: broken }).size, 0);
  writeStoredIdentities(new Map([[ID_A, { value: business, savedAt: 1 }]]), { storage: broken, now: 1 });
  clearStoredIdentities({ storage: broken });
});

test("a contributor who is not verified is kept on the phone too", () => {
  const kept = new Map();
  const storage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) };
  const now = 1_800_000_000_000;
  writeStoredIdentities(new Map([["a", { value: { category: null, contributor: true }, savedAt: now }], ["b", { value: { category: null }, savedAt: now }], ["c", { value: { category: null, contributor: false, contributorHidden: true }, savedAt: now }]]), { storage, now });
  assert.deepEqual([...readStoredIdentities({ storage, now }).keys()], ["a", "c"]);
});
