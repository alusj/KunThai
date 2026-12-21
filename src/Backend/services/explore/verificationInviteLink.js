// The link in an email invitation (explore-verification-invite-email):
//   https://kunthai.app/?verify_invite=<token>
// It is kept on this device until the person is signed in, even through
// account creation and email confirmation, then claimed once. Only the
// account whose confirmed email was invited can claim it (checked by the
// server), so keeping it here is harmless.

export const VERIFY_INVITE_PARAM = "verify_invite";
export const VERIFY_INVITE_EVENT = "kunthai-verification-invite-link";
const STORAGE_KEY = "kunthai-verification-invite";
const KEEP_MS = 14 * 24 * 3600 * 1000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export function parseVerificationInviteToken(rawUrl) {
  try {
    const token = new URL(String(rawUrl || "")).searchParams.get(VERIFY_INVITE_PARAM) || "";
    return TOKEN_PATTERN.test(token) ? token : "";
  } catch {
    return "";
  }
}

export function captureVerificationInviteFromUrl(rawUrl, { cleanAddressBar = false } = {}) {
  const token = parseVerificationInviteToken(rawUrl);
  if (!token) return "";
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token, at: Date.now() }));
  } catch {
    // Storage is optional: the link still works in this session below.
  }
  memoryToken = token;
  memoryFailedFor = "";
  if (cleanAddressBar && typeof window !== "undefined") {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete(VERIFY_INVITE_PARAM);
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // Leaving the address bar as it is is fine.
    }
  }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(VERIFY_INVITE_EVENT));
  return token;
}

let memoryToken = "";

let memoryFailedFor = "";

// userId: the signed-in account. A link that already failed for this account
// because it was sent to another email is kept for the right account, but not
// tried again for this one.
export function readPendingVerificationInvite(userId = "", now = Date.now()) {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (stored?.token && TOKEN_PATTERN.test(stored.token) && now - Number(stored.at || 0) < KEEP_MS) {
      return userId && stored.failedFor === userId ? "" : stored.token;
    }
  } catch {
    // Fall back to this session's copy.
  }
  return userId && memoryFailedFor === userId ? "" : memoryToken;
}

export function markVerificationInviteWrongAccount(userId) {
  memoryFailedFor = String(userId || "");
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (stored?.token) localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...stored, failedFor: memoryFailedFor }));
  } catch {
    // Nothing stored.
  }
}

export function clearPendingVerificationInvite() {
  memoryToken = "";
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing stored.
  }
}

// The server explains problems in English; show the usual ones translated.
export function claimProblemKey(message) {
  const text = String(message || "");
  const sentTo = text.match(/sent to (\S+@\S+?)\.(\s|$)/i);
  if (sentTo) return ["exploreVerification.linkWrongEmail", { email: sentTo[1] }];
  if (/confirm your email/i.test(text)) return ["exploreVerification.linkConfirmEmail"];
  if (/already been used/i.test(text)) return ["exploreVerification.linkUsed"];
  if (/not valid/i.test(text)) return ["exploreVerification.linkInvalid"];
  if (/no longer open/i.test(text)) return ["exploreVerification.linkClosed"];
  return null;
}

// On the web the link is read as soon as the app loads, before sign-in
// screens can change the address.
if (typeof window !== "undefined" && window.location) {
  captureVerificationInviteFromUrl(window.location.href, { cleanAddressBar: true });
}
