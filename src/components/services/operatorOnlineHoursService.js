import supabase from "../../Backend/lib/supabaseClient";
import { savedSessionUserId } from "../../Backend/services/notificationListCache";
import { onlineHoursDue } from "../transport/onlineHoursModel";

// The signed-in operator's automatic online hours (one entry per vehicle):
// [{ fleetId, companyFleetId, enabled, days, timezone, active, nextChangeAt }].
// The database switches them on and off by itself every minute
// (transport_online_hours_tick); this keeps a copy on the phone so the
// dashboard shows it at once, and lets an open app act on the exact minute.

const KEPT_PREFIX = "kunthai.onlineHours.v1:";
// Told after the server did what was due: detail { fleets: [{ fleetId, active }] }.
export const ONLINE_HOURS_SWITCHED_EVENT = "kunthai-online-hours-switched";

let memory = { userId: "", list: null };
const listeners = new Set();

function readKept(userId) {
  try {
    const value = JSON.parse(localStorage.getItem(`${KEPT_PREFIX}${userId}`) || "null");
    return Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function keep(userId, value) {
  const list = Array.isArray(value) ? value : [];
  memory = { userId, list };
  try {
    if (list.length) localStorage.setItem(`${KEPT_PREFIX}${userId}`, JSON.stringify(list));
    else localStorage.removeItem(`${KEPT_PREFIX}${userId}`);
  } catch {
    // Storage full or blocked: it is read again from the server next time.
  }
  for (const listener of listeners) listener();
  return list;
}

// What this phone knows, or null when it was never asked for this account.
export function keptOnlineHours(userId = savedSessionUserId()) {
  if (!userId) return null;
  if (memory.userId !== userId) memory = { userId, list: readKept(userId) };
  return memory.list;
}

export function subscribeOnlineHours(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function call(name, params) {
  const userId = savedSessionUserId();
  const { data, error } = await supabase.rpc(name, params);
  if (error) throw error;
  // Another account was opened meanwhile: this answer is not theirs.
  if (userId !== savedSessionUserId()) return [];
  return keep(userId, data);
}

export function loadOnlineHours() {
  return call("get_transport_online_hours");
}

export function phoneTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function saveOnlineHours({ fleetId = "", companyFleetId = "", enabled, days }) {
  return call("save_transport_online_hours", {
    p_fleet_id: fleetId || null,
    p_company_fleet_id: companyFleetId || null,
    p_enabled: Boolean(enabled),
    p_days: days,
    p_timezone: phoneTimeZone(),
  });
}

/** A vehicle that just went online on the server, for the screens showing it. */
export function announceVehicleOnline(fleetId) {
  if (!fleetId || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(ONLINE_HOURS_SWITCHED_EVENT, { detail: { fleets: [{ fleetId, active: true }] } }));
}

// Something is due: ask the server to do it now, then tell the dashboard where
// each vehicle stands. False when there was nothing to do.
export async function applyDueOnlineHours(now = Date.now()) {
  if (!onlineHoursDue(keptOnlineHours(), now)) return false;
  const after = await call("apply_transport_online_hours");
  const fleets = after.map((item) => ({ fleetId: item.fleetId, active: Boolean(item.active) }));
  window.dispatchEvent(new CustomEvent(ONLINE_HOURS_SWITCHED_EVENT, { detail: { fleets } }));
  return true;
}
