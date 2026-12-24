// What the seller dashboard will look like before its data arrives: the kind
// of shop, its name and whether the setup card is still there. Read from the overview the
// phone kept from the last visit, so the loading outline
// (SellerDashboardSkeleton.jsx) has the same sections as the screen that
// replaces it. No imports: it also runs in the first screen's bundle.

export const SELLER_OVERVIEW_STORAGE_KEY = "kunthai.sellerOverview";
export const ACTIVE_BUSINESS_HINT_KEY = "kunthai.marketplace.active-business-hint.v1";

// Everything submitted: the setup card goes and the profile shows Trusted.
export function sellerSetupComplete(health) {
  return Number(health?.score || 0) >= 100 || (health?.missingItems || []).length === 0;
}

export function sellerDashboardShape(overview, knownKind = "") {
  return {
    kind: overview?.business?.kind || knownKind || "retail",
    name: overview?.business?.name || "",
    setupCard: Boolean(overview?.health) && !sellerSetupComplete(overview.health),
  };
}

export function storedSellerDashboardShape(storage = typeof localStorage === "undefined" ? null : localStorage) {
  try {
    const stored = JSON.parse(storage.getItem(SELLER_OVERVIEW_STORAGE_KEY) || "null");
    const entries = Array.isArray(stored?.entries) ? stored.entries : [];
    const activeId = String(storage.getItem(ACTIVE_BUSINESS_HINT_KEY) || "").trim();
    const entry = activeId
      ? entries.find((item) => item?.businessId === activeId)
      : [...entries].sort((first, second) => Number(second?.savedAt || 0) - Number(first?.savedAt || 0))[0];
    return sellerDashboardShape(entry?.overview);
  } catch {
    return sellerDashboardShape(null);
  }
}
