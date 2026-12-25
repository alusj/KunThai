// Whether an account still owes its authenticator code, read from the sign-in
// saved on this phone: no network and no waiting. It is what supabase-js's own
// getAuthenticatorAssuranceLevel answers from (the token's level and the
// account's authenticators), but that call queues behind the token refresh,
// which a poor connection can hold for a long time.
// No imports: this also runs in node tests.

function tokenPayload(token) {
  try {
    const part = String(token || "").split(".")[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
  } catch {
    return null;
  }
}

function savedSessionOf(savedText, userId) {
  try {
    const saved = JSON.parse(savedText || "null");
    const session = saved?.currentSession || saved;
    return userId && session?.user?.id === userId ? session : null;
  } catch {
    return null;
  }
}

function verifiedAuthenticators(session) {
  return (session?.user?.factors || []).filter((factor) => factor?.status === "verified");
}

/** "required", "open", or "" when the saved sign-in cannot say. */
export function twoFactorAnswerFrom(savedText, userId) {
  const session = savedSessionOf(savedText, userId);
  const payload = tokenPayload(session?.access_token);
  if (!payload) return "";
  if (payload.aal === "aal2") return "open";
  return verifiedAuthenticators(session).length ? "required" : "open";
}

/** The authenticator app's id, so checking a code needs one request less. */
export function savedAuthenticatorId(savedText, userId) {
  const found = verifiedAuthenticators(savedSessionOf(savedText, userId))
    .find((factor) => !factor.factor_type || factor.factor_type === "totp");
  return found?.id || "";
}
