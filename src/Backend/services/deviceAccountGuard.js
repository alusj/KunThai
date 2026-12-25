// What KunThai keeps on the phone about one signed-in account, so a screen
// opens with something at once: whether there is a shop, the shop's name and
// figures, the operator account, likes. When another account is the one signed
// in, all of it is dropped before any screen reads it (deviceAccountStart.js
// at start-up, useAuth on a sign-in). It used to be dropped only once the
// sign-in library reported the new account, a moment after UrMall and UrRide
// had already drawn the previous account's shop or fleet from it.
//
// Only copies of what the server holds belong here: never a draft or a setting
// that exists on the phone alone. Copies that already name their account
// (messages, notifications, companies) look after themselves.
// No imports: this runs first of all, and in node tests.

export const DEVICE_ACCOUNT_KEY = "kunthai.device-account.v1";

export const ACCOUNT_COPY_KEYS = Object.freeze([
  // UrMall: the seller side.
  "kunthai.sellerOverview",
  "kunthai.sellerBusinesses.v1",
  "kunthai.sellerCustomerCare",
  "kunthai.sellerActivities",
  "kunthai.sellerAttention",
  "kunthai.marketplace.active-business-hint.v1",
  "kunthai.marketplace.has-business.v1",
  "kunthai.marketplace.sellerVerticals.v1",
  // UrRide: the operator account.
  "kuntai.transport.operatorAccount",
  // Explore.
  "explore-liked-posts",
  "explore-saved-posts",
  "explore-hidden-posts",
  "explore-followed-users",
  "kunthai.explore.connections.v4",
  "explore-notifications-cache",
  "explore-notifications-cache:meta",
]);

// Which screen inside UrMall was open (a seller screen must not reopen for an
// account without a shop).
export const ACCOUNT_SESSION_KEYS = Object.freeze([
  "kuntai-marketplace-nav",
  "kuntai.marketplace.areaViewSellerReturn",
  "kuntai.marketplace.areaViewSellerOrdersReturn",
]);

const SESSION_KEY_PATTERN = /^sb-.+-auth-token$/;

function removeAll(storage, keys) {
  keys.forEach((key) => {
    try {
      storage?.removeItem(key);
    } catch {
      // Storage can be blocked: there was nothing to read either.
    }
  });
}

/** The account in the sign-in saved on this phone ("" when signed out). */
export function savedAccountId(storage) {
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (!key || !SESSION_KEY_PATTERN.test(key)) continue;
      const saved = JSON.parse(storage.getItem(key) || "null");
      const id = saved?.user?.id || saved?.currentSession?.user?.id;
      if (id) return String(id);
    }
  } catch {
    // Unreadable: the live check decides later.
  }
  return "";
}

/** Makes this phone's copies belong to userId. True when another account's were dropped. */
export function claimDeviceForAccount(userId, { local, session } = {}) {
  if (!userId || !local) return false;
  try {
    const owner = local.getItem(DEVICE_ACCOUNT_KEY) || "";
    if (owner === userId) return false;
    if (owner) {
      removeAll(local, ACCOUNT_COPY_KEYS);
      removeAll(session, ACCOUNT_SESSION_KEYS);
    }
    local.setItem(DEVICE_ACCOUNT_KEY, userId);
    return Boolean(owner);
  } catch {
    return false;
  }
}

export function browserStorages() {
  try {
    return { local: window.localStorage, session: window.sessionStorage };
  } catch {
    return {};
  }
}
