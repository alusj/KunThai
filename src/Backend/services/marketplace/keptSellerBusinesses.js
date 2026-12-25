// What is kept on the phone about a seller's businesses between app starts:
// only what the dashboard shows and the person's role in each. Never the
// contact details, address, payout account or document names, which the full
// list also carries; screens that edit a business always read it afresh.

export const SELLER_BUSINESSES_STORAGE_KEY = "kunthai.sellerBusinesses.v1";

export function businessesToKeep(businesses) {
  return (businesses || []).filter((business) => business?.id && business.role).map((business) => ({
    id: business.id,
    businessKind: business.businessKind,
    role: business.role,
    adminResponsibilities: business.adminResponsibilities || null,
    verificationStatus: business.verificationStatus,
    identity: {
      businessKind: business.businessKind,
      businessName: business.identity?.businessName || "",
      logoUrl: business.identity?.logoUrl || "",
    },
    location: {
      country: business.location?.country || "",
      countryIso: business.location?.countryIso || "",
      currency: business.location?.currency || "",
      city: business.location?.city || "",
    },
    operations: business.operations || {},
  }));
}

// Null unless every entry is usable. A business without a role is dropped
// rather than read as the owner's (getBusinessPermissions defaults to owner).
export function parseKeptBusinesses(stored) {
  try {
    const list = JSON.parse(stored || "null");
    if (!Array.isArray(list)) return null;
    const usable = list.filter((business) => business?.id && ["owner", "admin"].includes(business.role) && business.identity);
    return usable.length ? usable : null;
  } catch {
    return null;
  }
}
