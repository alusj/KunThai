// New-device sign-in alerts (client side).
//
// After a sign-in the app tells the login-device-alert Edge Function which
// install it is, using a random id kept on this device. The function stores
// only a hash of it per account and emails the account when a device it has
// not seen before signs in. See supabase/functions/login-device-alert.
//
// The id lives under a key that the broken-session cleanup in useAuth (which
// removes keys containing "supabase", "sb-", "kuntai" or "kunthai") leaves
// alone, so signing out and back in on the same device is not a new device.

import { Capacitor } from "@capacitor/core";

import supabase from "../lib/supabaseClient";

const INSTALL_ID_KEY = "kt_device_install_id";
const REPORTED_KEY_PREFIX = "kt_device_reported:";

function randomId() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function getDeviceInstallId() {
  try {
    let id = localStorage.getItem(INSTALL_ID_KEY);
    if (!id || !/^[A-Za-z0-9_-]{16,128}$/.test(id)) {
      id = randomId();
      localStorage.setItem(INSTALL_ID_KEY, id);
    }
    return id;
  } catch {
    // Storage blocked (private browsing): a fresh id each time would email on
    // every sign-in, so skip the check rather than send false alerts.
    return "";
  }
}

function currentPlatform() {
  try {
    return Capacitor.getPlatform();
  } catch {
    return "web";
  }
}

// Fire-and-forget. Never throws and never blocks sign-in. Reports each account
// once per app session; the server also ignores devices it already knows.
export function reportSignInDevice(userId) {
  if (!userId) return;
  const deviceId = getDeviceInstallId();
  if (!deviceId) return;

  const reportedKey = `${REPORTED_KEY_PREFIX}${userId}`;
  try {
    if (sessionStorage.getItem(reportedKey)) return;
    sessionStorage.setItem(reportedKey, "1");
  } catch {
    // sessionStorage blocked: the server-side check still prevents repeats.
  }

  supabase.functions
    .invoke("login-device-alert", { body: { deviceId, platform: currentPlatform() } })
    .catch(() => {});
}
