import { Capacitor } from "@capacitor/core";

import { isDashboardResumeHeld, LONG_AWAY_MINUTES, onDashboardResumeHoldChange } from "./dashboardResume";
import { recordLifecycle } from "./lifecycleAudit";
import { setNativeLongAway } from "./nativeLaunch";
import { keepTapForRestart } from "./tapAfterRestart";

// One KunThai splash, only after a long time away (2026-12-18).
//
// In the iPhone and Android apps, coming back after LONG_AWAY_MINUTES or more
// (dashboardResume.js) shows the KunThai splash once. Under it the app starts
// fresh, exactly once, on a main dashboard, and the splash leaves as soon as
// that fresh start has drawn its first screen. Shorter breaks show no splash:
// KunThai carries on where it was and its screens refresh their data quietly.
//
// Before, the native side put the splash up after 15 minutes but did not
// restart the page: the splash saw the old page already "ready" and left at
// once (a flash), and the old page's requests, stuck on connections the phone
// had closed, could leave the feed loading for good.
//
// The native side (KunThaiBridgeViewController.swift, MainActivity.java)
// decides whether to show the splash from the minutes and hold that this file
// reports, then calls window.__ktLongAwayRestart(). A live trip or Area View
// navigation holds the restart off, and then no splash shows at all.

const FRESH_START_PATH = "/?ktFresh=1";

export function restartAfterLongAway() {
  if (isDashboardResumeHeld()) return "held";
  recordLifecycle("long-away-restart", "app");
  // A tapped notification or icon-menu choice is opened by the fresh start.
  keepTapForRestart();
  try {
    // The fresh start opens on a main dashboard, not the inner screen that
    // was open (quietReload.js clears it too, on arrival).
    sessionStorage.clear();
  } catch {
    // Storage blocked: the fresh start still opens on the dashboard.
  }
  window.location.replace(`${window.location.origin}${FRESH_START_PATH}`);
  return "restarting";
}

export function installLongAwayRestart() {
  if (typeof window === "undefined") return;
  try {
    if (!Capacitor.isNativePlatform()) return;
  } catch {
    return;
  }
  window.__ktLongAwayRestart = restartAfterLongAway;
  setNativeLongAway({ afterMinutes: LONG_AWAY_MINUTES, held: isDashboardResumeHeld() });
  onDashboardResumeHoldChange((held) => {
    setNativeLongAway({ afterMinutes: LONG_AWAY_MINUTES, held });
  });
}
