import supabase from "../lib/supabaseClient";

// Notification and message lists as last loaded on this phone, per account,
// so a bell or inbox opens with them at once (cold start and iOS page reloads
// included) while a fresh copy loads quietly. Signing out clears them
// (sessionService clearSocialSessionCache).
export const NOTIFICATION_LIST_CACHE_PREFIX = "kunthai.notificationList.v1:";
const MAX_ITEMS = 60;

// The signed-in account from the session saved on this phone: no network.
// Only decides whose copy to show; every server read still sends the token.
export function savedSessionUserId() {
  try {
    const key = supabase.auth.storageKey;
    if (!key || typeof localStorage === "undefined") return "";
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    return String(saved?.user?.id || saved?.currentSession?.user?.id || "");
  } catch {
    return "";
  }
}

function cacheKey(scope, userId) {
  return `${NOTIFICATION_LIST_CACHE_PREFIX}${scope}:${userId}`;
}

export function readNotificationList(scope, userId = savedSessionUserId()) {
  if (!scope || !userId) return [];
  try {
    const value = JSON.parse(localStorage.getItem(cacheKey(scope, userId)) || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function writeNotificationList(scope, items, userId = savedSessionUserId()) {
  if (!scope || !userId) return;
  try {
    const plain = JSON.parse(JSON.stringify((Array.isArray(items) ? items : []).slice(0, MAX_ITEMS)));
    localStorage.setItem(cacheKey(scope, userId), JSON.stringify(plain));
  } catch {
    // Storage full or unavailable: the list just loads from the network.
  }
}

export function clearNotificationLists() {
  try {
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(NOTIFICATION_LIST_CACHE_PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    // Storage unavailable.
  }
}
