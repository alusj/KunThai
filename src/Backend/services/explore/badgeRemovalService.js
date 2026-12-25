import supabase from "../../lib/supabaseClient";

// A verified badge is not a switch of the account owner's: they ask for it to
// be taken off, and an officer answers. Every rule is enforced in the database
// (migration 20261226113700); this only asks.

// Must match the check on explore_badge_removal_requests.reason.
export const REMOVAL_REASONS = ["role_changed", "wrong_details", "privacy", "closed", "not_needed", "other"];
export const REMOVAL_DETAILS_MIN = 10;
export const REMOVAL_DETAILS_MAX = 500;
export const BADGE_REMOVALS_CHANGED_EVENT = "kunthai-badge-removals-changed";

function clean(text) {
  return String(text || "").trim().replace(/\s+/g, " ");
}

export function removalDetailsReady(details) {
  return clean(details).length >= REMOVAL_DETAILS_MIN;
}

// form: { credentialId, reason, details, understood }
export function removalFormReady(form = {}) {
  return Boolean(form.credentialId) && REMOVAL_REASONS.includes(form.reason) && removalDetailsReady(form.details) && form.understood === true;
}

async function call(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(String(error.message || "").trim() || "Something went wrong. Try again.");
  return Array.isArray(data) ? data : [];
}

// Told to every place that shows a badge's state (the badge's own card, the
// Verification screen), so they never disagree.
function announce(badges) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(BADGE_REMOVALS_CHANGED_EVENT, { detail: badges }));
  return badges;
}

// The account's own badges, the one people see first:
// [{ credentialId, kind, category, request: { id, status, note, ... } | null }]
export function fetchMyBadgeRemovals() {
  return call("explore_my_badge_removals");
}

export async function requestBadgeRemoval({ credentialId, reason, details }) {
  return announce(await call("explore_request_badge_removal", { p_credential_id: credentialId, p_reason: reason, p_details: clean(details) }));
}

export async function cancelBadgeRemoval(requestId) {
  return announce(await call("explore_cancel_badge_removal", { p_request_id: requestId }));
}
