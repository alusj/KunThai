import { savedSessionUserId } from "../notificationListCache";

// The account's own verification overview as last loaded on this phone, so
// the Verification screen opens with it at once while a fresh copy loads.
// Per account; signing out clears it (sessionService).
export const MY_VERIFICATION_CACHE_PREFIX = "kunthai.myVerification.v1:";
// Fired with the new overview, so the profile header follows the Verification screen.
export const MY_VERIFICATION_CHANGED_EVENT = "kunthai-my-verification-changed";

export function readCachedMyVerification(userId = savedSessionUserId()) {
  if (!userId) return null;
  try {
    const value = JSON.parse(localStorage.getItem(`${MY_VERIFICATION_CACHE_PREFIX}${userId}`) || "null");
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

export function writeCachedMyVerification(value, userId = savedSessionUserId()) {
  if (!userId || !value || typeof value !== "object") return;
  try {
    localStorage.setItem(`${MY_VERIFICATION_CACHE_PREFIX}${userId}`, JSON.stringify(value));
  } catch {
    // Storage full or unavailable: the screen just loads from the network.
  }
  if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
    window.dispatchEvent(new CustomEvent(MY_VERIFICATION_CHANGED_EVENT, { detail: value }));
  }
}

export function clearCachedMyVerification() {
  try {
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(MY_VERIFICATION_CACHE_PREFIX)) localStorage.removeItem(key);
    }
  } catch {
    // Storage unavailable.
  }
}
