import { registerSellerAccountReset } from "./sellerMemoryRegistry";
import { MARKETPLACE_BUSINESS_CHANGED_EVENT } from "../services/marketplace/sellerRegistrationService";
import { SELLER_BUSINESSES_STORAGE_KEY, businessesToKeep, parseKeptBusinesses } from "../services/marketplace/keptSellerBusinesses";

// The last business list, with this account's role in each, so the dashboard
// knows the person's permissions at once: in memory while the app runs, and on
// the phone (the few fields the dashboard itself needs) for a fresh start,
// which used to wait 6-9 s for the list with everything else already known.
// The live list still loads each time and replaces it, and the database checks
// every read and change whatever is remembered here. It belongs to the
// signed-in account (sellerMemoryRegistry.js).
let businesses = null;

export function rememberedSellerBusinesses() {
  if (!businesses) {
    try {
      businesses = parseKeptBusinesses(localStorage.getItem(SELLER_BUSINESSES_STORAGE_KEY));
    } catch {
      // Storage blocked: the dashboard waits for the live list.
    }
  }
  return businesses;
}

export function rememberSellerBusinesses(items) {
  if (!items?.length) {
    forgetSellerBusinesses();
    return;
  }
  businesses = items;
  try {
    localStorage.setItem(SELLER_BUSINESSES_STORAGE_KEY, JSON.stringify(businessesToKeep(items)));
  } catch {
    // Storage blocked or full: only this run remembers it.
  }
}

export function forgetSellerBusinesses() {
  businesses = null;
  try {
    localStorage.removeItem(SELLER_BUSINESSES_STORAGE_KEY);
  } catch {
    // Nothing was kept.
  }
}

registerSellerAccountReset(forgetSellerBusinesses);

// A deleted business is announced with no active business: never open on it.
if (typeof window !== "undefined") {
  window.addEventListener(MARKETPLACE_BUSINESS_CHANGED_EVENT, (event) => {
    if (!event?.detail?.businessId) forgetSellerBusinesses();
  });
}
