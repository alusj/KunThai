// Seller caution card — the pure rules behind it.
//
// Explore asks every author to confirm a strict posting check before a post
// goes live. UrMall does the same for sellers: before a new listing is
// published (a shop product, a meal, hotel photos, a property, a personal
// item) or a service profile is sent for its ID check, a caution card lists
// the rules that matter for that kind and links the UrMall policies.
//
// Edits of something already live do not ask again, so a shop updating a
// price is never held up. Unlike the buyer's order card there is no "don't
// show again": publishing always asks, the same as Explore.
//
// No React here, so it runs in plain Node tests.

export const LISTING_CAUTION_KINDS = Object.freeze(["product", "meal", "hotel", "property", "item", "service"]);

const SHARED_RULES = Object.freeze(["listingCaution.rule.banned", "listingCaution.rule.agree", "listingCaution.rule.strike"]);

const LINKS = Object.freeze({
  urmall: { labelKey: "listingCaution.link.urmall", href: "/policy-center/urmall" },
  seller: { labelKey: "listingCaution.link.seller", href: "/policy-center/seller-standards" },
  refunds: { labelKey: "listingCaution.link.refunds", href: "/policy-center/refunds-disputes" },
  verification: { labelKey: "listingCaution.link.verification", href: "/policy-center/verification" },
  terms: { labelKey: "listingCaution.link.terms", href: "/terms" },
});

export function normalizeListingCautionKind(kind) {
  return LISTING_CAUTION_KINDS.includes(kind) ? kind : "product";
}

// Everything the card shows for one kind, as translation keys and links.
export function listingCautionContent(kind) {
  const safeKind = normalizeListingCautionKind(kind);
  const service = safeKind === "service";
  return {
    kind: safeKind,
    titleKey: service ? "listingCaution.titleService" : "listingCaution.titleLive",
    introKey: service ? "listingCaution.introService" : "listingCaution.intro",
    ruleKeys: [`listingCaution.rule.${safeKind}`, ...SHARED_RULES],
    links: service
      ? [LINKS.urmall, LINKS.seller, LINKS.verification, LINKS.terms]
      : [LINKS.urmall, LINKS.seller, LINKS.refunds, LINKS.terms],
    confirmKey: service ? "listingCaution.send" : "listingCaution.publish",
  };
}

// A service profile is checked by staff only when it is first sent (or sent
// again after a rejection); saving changes to a live profile does not ask.
export function serviceProfileNeedsCaution(submit, existingStatus = "") {
  return Boolean(submit) && ["", "draft", "rejected"].includes(String(existingStatus || ""));
}
