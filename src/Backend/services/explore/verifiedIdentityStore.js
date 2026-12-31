// Verified identities as last seen on this phone, so name headers show the
// badge (and a professional's position and institution) the moment the app
// starts, before the network answers. A badge is public, so one copy serves
// every account on the phone. Saved copies are only a starting point: each
// header still asks the server, and the live answer replaces the copy (a
// revoked badge disappears as soon as that answer arrives).

import { hasAnyBadge } from "./verifiedIdentityModel.js";

export const VERIFIED_IDENTITY_STORE_KEY = "kunthai.verifiedIdentities.v1";
export const STORE_MAX_ENTRIES = 400;
export const STORE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function defaultStorage() {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function validValue(value) {
  return typeof value === "object" && hasAnyBadge(value);
}

// -> Map(userId -> { value, savedAt }) of people with a badge only.
export function readStoredIdentities({ storage = defaultStorage(), now = Date.now() } = {}) {
  const result = new Map();
  if (!storage) return result;
  try {
    const parsed = JSON.parse(storage.getItem(VERIFIED_IDENTITY_STORE_KEY) || "null");
    const entries = Array.isArray(parsed?.entries) ? parsed.entries : [];
    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length < 3) continue;
      const [userId, value, savedAt] = entry;
      if (!userId || !validValue(value) || !Number.isFinite(savedAt)) continue;
      if (now - savedAt > STORE_MAX_AGE_MS) continue;
      result.set(userId, { value, savedAt });
    }
  } catch {
    // A damaged copy is ignored; badges then load from the network.
  }
  return result;
}

// stored: Map(userId -> { value, savedAt }); value null means "not verified"
// and drops the saved copy. Keeps the most recently confirmed entries.
export function writeStoredIdentities(stored, { storage = defaultStorage(), now = Date.now() } = {}) {
  if (!storage) return;
  const entries = [];
  for (const [userId, item] of stored || []) {
    if (!userId || !item || !validValue(item.value) || !Number.isFinite(item.savedAt)) continue;
    if (now - item.savedAt > STORE_MAX_AGE_MS) continue;
    entries.push([userId, item.value, item.savedAt]);
  }
  entries.sort((a, b) => b[2] - a[2]);
  try {
    storage.setItem(VERIFIED_IDENTITY_STORE_KEY, JSON.stringify({ entries: entries.slice(0, STORE_MAX_ENTRIES) }));
  } catch {
    // Storage full or unavailable: badges just load from the network.
  }
}

export function clearStoredIdentities({ storage = defaultStorage() } = {}) {
  try {
    storage?.removeItem(VERIFIED_IDENTITY_STORE_KEY);
  } catch {
    // Storage unavailable.
  }
}
