import supabase from "../../lib/supabaseClient";

// New names on verified accounts. The database decides (a different name waits
// for an officer, also for older app versions); this only asks it beforehand,
// so the person is told why before saving.

export const NAME_REASONS = ["different_name", "reserved_word", "other_verified"];

// { needsApproval, declined, reason }. A failed question never blocks saving:
// the database applies the same rule to the save itself.
export async function checkNameChange(name) {
  const { data, error } = await supabase.rpc("explore_name_change_check", { p_name: String(name || "").trim() });
  if (error || !data || data.instant !== false) return { needsApproval: false, declined: false, reason: "" };
  return {
    needsApproval: true,
    declined: Boolean(data.declined),
    reason: NAME_REASONS.includes(data.reason) ? data.reason : "different_name",
  };
}

// The name waiting for an officer, or one declined in the last week.
export async function fetchMyNameChange() {
  const { data, error } = await supabase.rpc("explore_my_name_change");
  return error ? null : data || null;
}

export const NAME_REASON_MIN = 10;
export const NAME_REASON_MAX = 300;

export function nameReasonReady(reason) {
  return String(reason || "").trim().replace(/\s+/g, " ").length >= NAME_REASON_MIN;
}

// Why the person wants the new name. Only the verification team reads it.
export async function sendNameChangeReason(reason) {
  const { error } = await supabase.rpc("explore_name_change_reason", { p_reason: String(reason || "").trim() });
  if (error) throw error;
}

export async function cancelNameChange() {
  const { error } = await supabase.rpc("explore_cancel_name_change");
  if (error) throw error;
}

// What the server kept after a save: the old name (and photo) while the new
// one waits.
export function heldNameChange(updated = {}, savedRow = null) {
  if (!savedRow || typeof savedRow.display_name !== "string" || !savedRow.display_name.trim()) return null;
  if (savedRow.display_name === updated.displayName) return null;
  return {
    askedName: updated.displayName,
    displayName: savedRow.display_name,
    avatarUrl: savedRow.avatar_url ?? updated.avatarUrl,
  };
}

// Fields left as they were, for updateExploreProfile.
export function unchangedFields(values = {}, profile = {}) {
  return ["displayName", "avatarUrl"].filter((field) => profile?.[field] && values[field] === profile[field]);
}

// True when the name is the only edit: keeping the old name leaves nothing to save.
export function onlyNameEdited(values = {}, profile = {}) {
  return Object.keys(values).every((field) => field === "displayName" || values[field] === profile?.[field]);
}
