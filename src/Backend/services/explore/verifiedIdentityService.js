import supabase from "../../lib/supabaseClient";
import { hasAnyBadge, isVerifiableUserId, normalizeIdentityRow } from "./verifiedIdentityModel";
import { readStoredIdentities, writeStoredIdentities } from "./verifiedIdentityStore";

// Verified identities for name headers. Every header asks for its user id;
// requests made in the same moment (one page of posts, comments or people)
// are sent together as one call of up to 100 ids, and answers are cached for
// five minutes. The database applies expiry and revocation itself, so a
// cached badge can be at most five minutes stale.
//
// Verified identities are also kept on the phone (verifiedIdentityStore), so
// after a restart the badges show at once from that copy while the headers
// ask the server again; the live answer then replaces the copy.

const TTL_MS = 5 * 60 * 1000;
const MISS_TTL_MS = 60 * 1000;
const BATCH_SIZE = 100;

const cache = new Map(); // userId -> { value, at, ttl }
const queued = new Set();
const inFlight = new Set();
const listeners = new Set();
let flushScheduled = false;
let unavailable = false;

// Saved copies start stale (at 0): shown at once, but asked for again.
const stored = readStoredIdentities();
for (const [id, item] of stored) cache.set(id, { value: item.value, at: 0, ttl: TTL_MS });

function rememberIdentities(ids, found, now) {
  let changed = false;
  ids.forEach((id) => {
    const value = found.get(id) || null;
    if (hasAnyBadge(value)) {
      stored.set(id, { value, savedAt: now });
      changed = true;
    } else if (stored.delete(id)) {
      changed = true;
    }
  });
  if (changed) writeStoredIdentities(stored, { now });
}

function notify(ids) {
  for (const listener of listeners) {
    try {
      listener(ids);
    } catch {
      // A listener must never break the others.
    }
  }
}

function fresh(entry) {
  return entry && Date.now() - entry.at < entry.ttl;
}

export function getCachedIdentity(userId) {
  const entry = cache.get(userId);
  return entry ? entry.value : undefined;
}

export function subscribeIdentities(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Asks again without blanking: the badge on screen stays until the new
// answer replaces it.
export function invalidateIdentities(userIds) {
  const ids = userIds ? [].concat(userIds) : [...cache.keys()];
  ids.forEach((id) => {
    const entry = cache.get(id);
    if (entry) cache.set(id, { ...entry, at: 0 });
  });
  requestIdentities(ids);
}

async function flush() {
  flushScheduled = false;
  const ids = [...queued].slice(0, BATCH_SIZE);
  ids.forEach((id) => {
    queued.delete(id);
    inFlight.add(id);
  });
  if (queued.size) scheduleFlush();
  if (!ids.length) return;

  try {
    const { data, error } = await supabase.rpc("explore_public_identities", { p_user_ids: ids });
    if (error) throw error;
    const found = new Map((data || []).map((row) => [row.user_id, normalizeIdentityRow(row)]));
    const now = Date.now();
    ids.forEach((id) => {
      const value = found.get(id) || null;
      cache.set(id, { value, at: now, ttl: TTL_MS });
    });
    rememberIdentities(ids, found, now);
  } catch (error) {
    // Before the verification migration runs the function does not exist:
    // stop asking for this session and show no badges.
    const text = String(error?.message || error?.code || "");
    if (error?.code === "PGRST202" || /explore_public_identities/.test(text)) unavailable = true;
    const now = Date.now();
    // A failed request keeps any badge already shown (a saved copy included)
    // and tries again after a minute.
    ids.forEach((id) => {
      const entry = cache.get(id);
      cache.set(id, { value: entry ? entry.value : null, at: now, ttl: MISS_TTL_MS });
    });
  } finally {
    ids.forEach((id) => inFlight.delete(id));
    notify(ids);
  }
}

function scheduleFlush() {
  if (flushScheduled) return;
  flushScheduled = true;
  // Collect every header rendered in this pass before asking.
  setTimeout(flush, 0);
}

export function requestIdentities(userIds) {
  if (unavailable) return;
  let added = false;
  for (const id of [].concat(userIds || [])) {
    if (!isVerifiableUserId(id) || inFlight.has(id) || queued.has(id) || fresh(cache.get(id))) continue;
    queued.add(id);
    added = true;
  }
  if (added) scheduleFlush();
}

// Shows or hides the person's own Contributor badge. The screen changes on the
// tap; if it cannot be saved the badge goes back and the error is thrown.
// Saves run one after the other, so the last tap is what is kept.
const visibility = { confirmed: true, last: Promise.resolve(), waiting: 0 };
export function setContributorVisible(userId, visible) {
  const show = (on) => {
    const value = cache.get(userId)?.value;
    if (!value) return;
    cache.set(userId, { value: { ...value, contributor: on, contributorHidden: !on }, at: Date.now(), ttl: TTL_MS });
    notify([userId]);
  };
  if (!visibility.waiting) visibility.confirmed = cache.get(userId)?.value?.contributor === true;
  visibility.waiting += 1;
  show(visible);
  const save = visibility.last.then(async () => {
    const { error } = await supabase.rpc("set_contributor_visible", { p_visible: visible });
    visibility.waiting -= 1;
    if (!error) visibility.confirmed = visible;
    if (!visibility.waiting) {
      if (error) show(visibility.confirmed);
      invalidateIdentities(userId);
    }
    if (error) throw error;
  });
  visibility.last = save.catch(() => {});
  return save;
}

// Test hook: forget everything.
export function resetIdentityCacheForTests() {
  cache.clear();
  queued.clear();
  inFlight.clear();
  unavailable = false;
}
