// Helpers for the Facebook profile photo copy (facebookProfilePhoto.js).

const FACEBOOK_PHOTO_HOSTS = ["platform-lookaside.fbsbx.com", "fbcdn.net"];

export function isFacebookPhotoUrl(value) {
  try {
    const url = new URL(String(value || ""));
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && FACEBOOK_PHOTO_HOSTS.some((name) => host === name || host.endsWith(`.${name}`));
  } catch {
    return false;
  }
}

// The identity the person used last, by its own sign-in time.
export function lastSignInProvider(user) {
  const identities = Array.isArray(user?.identities) ? user.identities : [];
  let latest = null;
  for (const identity of identities) {
    const at = Date.parse(identity?.last_sign_in_at || identity?.updated_at || "") || 0;
    if (!latest || at > latest.at) latest = { provider: identity?.provider || "", at };
  }
  return latest?.provider || "";
}
