import supabase from "../../lib/supabaseClient";
import { isVerifiableUserId, normalizeIdentityRow } from "./verifiedIdentityModel";

// Verified identities for name headers. Every header asks for its user id;
// requests made in the same moment (one page of posts, comments or people)
// are sent together as one call of up to 100 ids, and answers are cached for
// five minutes. The database applies expiry and revocation itself, so a
// cached badge can be at most five minutes stale.

const TTL_MS = 5 * 60 * 1000;
const MISS_TTL_MS = 60 * 1000;
const BATCH_SIZE = 100;

const cache = new Map(); // userId -> { value, at, ttl }
const queued = new Set();
const inFlight = new Set();
const listeners = new Set();
let flushScheduled = false;
let unavailable = false;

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

export function invalidateIdentities(userIds) {
  const ids = userIds ? [].concat(userIds) : [...cache.keys()];
  ids.forEach((id) => cache.delete(id));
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
  } catch (error) {
    // Before the verification migration runs the function does not exist:
    // stop asking for this session and show no badges.
    const text = String(error?.message || error?.code || "");
    if (error?.code === "PGRST202" || /explore_public_identities/.test(text)) unavailable = true;
    const now = Date.now();
    ids.forEach((id) => {
      if (!cache.has(id)) cache.set(id, { value: null, at: now, ttl: MISS_TTL_MS });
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

// Test hook: forget everything.
export function resetIdentityCacheForTests() {
  cache.clear();
  queued.clear();
  inFlight.clear();
  unavailable = false;
}
