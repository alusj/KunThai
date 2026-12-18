// The last onboarding screen ("Choose your default experience") saves only
// its own choices and the "done" mark: the identity screen before it has
// already saved the account. When that last save can't reach the server (no
// connection, a timeout, the server unavailable), the person is let in anyway
// and the choices wait on this phone until the server takes them
// (onboardingService: finishOnboarding, watchPendingOnboardingDone).
//
// Only a sign-in that is no longer valid stops them: they have to sign in
// again, and a save for that account can't be kept for later.

const KEY_PREFIX = "kunthai-onboarding-done-pending:";
const SURFACES = new Set(["explore", "marketplace", "transport"]);
const DEFAULT_SURFACE = "explore";
const SIGNED_OUT_CODES = new Set(["session_not_found", "bad_jwt", "user_not_found", "refresh_token_not_found", "session_expired"]);

/** The auth metadata the last screen writes. */
export function onboardingDoneMetadata({ interests, primarySurface } = {}) {
  return {
    interests: Array.isArray(interests) ? interests.filter((item) => typeof item === "string" && item) : [],
    primary_surface: SURFACES.has(primarySurface) ? primarySurface : DEFAULT_SURFACE,
    onboarding_complete: true,
    // Steps keep their old numbers; 4 has always meant "finished".
    onboarding_step: 4,
  };
}

/** True when the failure means the sign-in itself is gone. */
export function isSignedOutError(error) {
  if (!error) return false;
  const status = Number(error.status || 0);
  if (status === 401 || status === 403) return true;
  if (SIGNED_OUT_CODES.has(String(error.code || ""))) return true;
  return error.name === "AuthSessionMissingError" || /no active session/i.test(String(error.message || ""));
}

function defaultStore() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

/** The choices waiting on this phone for this account, or null. */
export function readPendingOnboardingDone(userId, store = defaultStore()) {
  if (!userId || !store) return null;
  try {
    const parsed = JSON.parse(store.getItem(`${KEY_PREFIX}${userId}`) || "null");
    return parsed && typeof parsed === "object" && parsed.onboarding_complete === true
      ? onboardingDoneMetadata({ interests: parsed.interests, primarySurface: parsed.primary_surface })
      : null;
  } catch {
    return null;
  }
}

export function writePendingOnboardingDone(userId, metadata, store = defaultStore()) {
  if (!userId || !store) return false;
  try {
    store.setItem(`${KEY_PREFIX}${userId}`, JSON.stringify(metadata));
    return true;
  } catch {
    return false;
  }
}

export function clearPendingOnboardingDone(userId, store = defaultStore()) {
  if (!userId || !store) return;
  try {
    store.removeItem(`${KEY_PREFIX}${userId}`);
  } catch {
    // Nothing stored, or storage blocked: nothing to clear.
  }
}
