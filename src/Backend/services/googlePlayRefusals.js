// What the Android app does with a Google Play purchase that KunThai's server
// refused (src/Backend/services/googlePlayBillingService.js).
//
// A purchase is consumed only after KunThai has added its credits, or when
// Google itself says it was cancelled or refunded ("revoked"). Any other
// refusal leaves the purchase unconsumed and unacknowledged: it is offered
// again and retried, and if it can never be credited, Google Play refunds the
// buyer by itself after three days. Consuming it would take that refund away.
const CONSUMABLE_REFUSALS = new Set(["revoked"]);

// Refusals that won't change by retrying in the same app session; the purchase
// is kept and tried again on the next start or sign-in. "wrong_account" is
// credited once the account that made it signs in.
const RETAINED_REFUSALS = new Set(["wrong_account", "invalid_purchase", "unknown_product"]);

export function shouldConsumeAfterRefusal(code) {
  return CONSUMABLE_REFUSALS.has(String(code || ""));
}

export function isRetainedRefusal(code) {
  return RETAINED_REFUSALS.has(String(code || ""));
}
