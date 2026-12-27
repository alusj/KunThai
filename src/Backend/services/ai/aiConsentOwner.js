// Which account a KAI permission belongs to. Kept apart from aiConsent.js
// (which needs the translations) so Node tests can load it.

const CONSENT_KEY_PREFIX = "kunthai.ai.consent.v2:";

/** Where one account's answer is kept on this device. */
export function consentStorageKey(userId) {
  return `${CONSENT_KEY_PREFIX}${String(userId || "").trim() || "signed-out"}`;
}

/**
 * The signed-in account, read from the session supabase-js keeps on this
 * device (localStorage "sb-<project>-auth-token"). Synchronous, so screens can
 * ask hasAiConsent() while rendering. "" when nobody is signed in.
 */
export function readSignedInUserId(storage = typeof localStorage === "undefined" ? null : localStorage) {
  if (!storage) return "";
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index) || "";
      if (!/^sb-.+-auth-token$/.test(key)) continue;
      const session = JSON.parse(storage.getItem(key) || "null");
      const id = session?.user?.id || session?.currentSession?.user?.id || "";
      if (id) return String(id);
    }
  } catch {
    // Unreadable storage counts as signed out.
  }
  return "";
}

