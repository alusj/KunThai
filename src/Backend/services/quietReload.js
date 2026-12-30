import { Capacitor } from "@capacitor/core";

import { FRESH_START_PARAM } from "./appRestart";
import { recordLifecycle } from "./lifecycleAudit";

// A short break never reloads KunThai: it carries on where it was. After a
// long time away (dashboardResume.js LONG_AWAY_MINUTES) the phone apps show
// the splash once and start fresh on the start page with a marker
// (FRESH_START_PARAM, longAwayRestart.js), which starts like a cold launch:
// sessionStorage is cleared, so no old tab or inner screen comes back. The
// native apps also reload a page iOS or Android cleared in the background.

export function consumeFreshStart() {
  if (typeof window === "undefined") return false;
  let params;
  try {
    params = new URLSearchParams(window.location.search);
  } catch {
    return false;
  }
  if (!params.has(FRESH_START_PARAM)) return false;
  try {
    sessionStorage.clear();
  } catch {
    // Storage blocked: the app still starts, on the restored screens.
  }
  params.delete(FRESH_START_PARAM);
  const query = params.toString();
  try {
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  } catch {
    // The marker stays in the address; harmless.
  }
  recordLifecycle("fresh-start", "app");
  return true;
}

// In the phone apps, App.jsx's web-only dashboard reset stays off: the
// native side's long-away restart does that job there.
export function installQuietReload() {
  if (typeof window === "undefined") return;
  try {
    if (!Capacitor.isNativePlatform()) return;
  } catch {
    return;
  }
  window.__ktNativeQuietReload = true;
}
