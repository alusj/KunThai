import { t } from "../../../i18n";
import { consentStorageKey, readSignedInUserId } from "./aiConsentOwner.js";

export { consentStorageKey, readSignedInUserId };

// KAI — permission before anything is sent to the AI provider.
//
// App Store Review Guideline 5.1.2(i): personal data may only go to a
// third-party AI after the app says who receives it and the person agrees.
// runAiTask awaits ensureAiConsent() before every request, so no screen can
// skip it. The answer belongs to the signed-in account (2026-12-27): on a
// phone shared by several people, each account is asked for itself. It is kept
// on this device per account; a "Not now" asks again the next time.

export const AI_CONSENT_EVENT = "kunthai-ai-consent";
export const AI_CONSENT_DECLINED = "consent_declined";
// The old device-wide answer ("kunthai.ai.consent.v1") is not read any more:
// it could have been given by another person on the same phone.

const grantedThisSession = new Set();
let pending = null;
let pendingOwner = "";

export function hasAiConsent(userId = readSignedInUserId()) {
  const owner = consentStorageKey(userId);
  if (grantedThisSession.has(owner)) return true;
  try {
    return localStorage.getItem(owner) === "granted";
  } catch {
    return false;
  }
}

function rememberConsent(userId) {
  const owner = consentStorageKey(userId);
  grantedThisSession.add(owner);
  try {
    localStorage.setItem(owner, "granted");
  } catch {
    // Kept in memory for this session; asked again after a restart.
  }
}

/** Resolves true once the person has allowed KAI, false when they decline. */
export function ensureAiConsent() {
  const userId = readSignedInUserId();
  if (hasAiConsent(userId)) return Promise.resolve(true);
  if (typeof window === "undefined") return Promise.resolve(false);
  // Requests fired together (by the same account) share one prompt.
  if (pending && pendingOwner === userId) return pending;
  pendingOwner = userId;

  pending = new Promise((resolve) => {
    const detail = { handled: false, resolve };
    window.dispatchEvent(new CustomEvent(AI_CONSENT_EVENT, { detail }));
    // AiAssistantHost shows the prompt; without it, the system dialog asks.
    if (!detail.handled) resolve(window.confirm(`${t("aiConsent.title")}\n\n${t("aiConsent.body")}`));
  }).then((granted) => {
    pending = null;
    pendingOwner = "";
    if (granted) rememberConsent(userId);
    return Boolean(granted);
  });

  return pending;
}
