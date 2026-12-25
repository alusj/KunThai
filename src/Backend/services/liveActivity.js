// "Something new in UrMall / UrRide": tells every badge to count again now.
//
// Live changes and phone notifications used to reach the bottom tabs only. The
// badges inside UrMall and UrRide (orders, messages, the business switcher)
// waited for their once-a-minute timer, and a count read again within 15 s came
// from the saved answer of the last read, without the new order (2026-12-25).

import { LIVE_CONNECTION_RESTORED_EVENT } from "../lib/liveConnection.js";
import { invalidateCache } from "../lib/queryCache.js";
import { hurryLiveReads } from "../lib/requestScheduler.js";

export const LIVE_ACTIVITY_EVENT = "kunthai-live-activity";

// Saved answers (queryCache) a change in each area makes old.
const SAVED_ANSWERS = {
  marketplace: ["buyer-orders", "buyer-messages"],
  transport: ["operator-dashboard", "transport-dashboard:active-trip-count"],
};
// A burst (an order, its message and its notice) is one read; a busy shop or
// fleet reads at most this often.
const SETTLE_MS = 120;
const MIN_GAP_MS = 2000;

// The area a push route belongs to ("urmall:orders", "urride:...", "orders").
export function liveAreaForRoute(route = "") {
  const value = String(route || "");
  if (value === "orders" || value.startsWith("urmall")) return "marketplace";
  return value.startsWith("urride") ? "transport" : "";
}

// source: "live" (a database change) or "push" (a phone notification that
// arrived while KunThai is open).
export function announceLiveActivity(area, source = "live") {
  if (!SAVED_ANSWERS[area]) return;
  SAVED_ANSWERS[area].forEach((key) => invalidateCache(key));
  hurryLiveReads();
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(LIVE_ACTIVITY_EVENT, { detail: { area, source } }));
}

/** Runs `run` soon after something new in `area`, and after live updates were
 * down for a while. Returns the cleanup. */
export function onLiveActivity(area, run, { settleMs = SETTLE_MS, minGapMs = MIN_GAP_MS } = {}) {
  let timer = 0;
  let lastRunAt = 0;
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = 0;
      lastRunAt = Date.now();
      run();
    }, Math.max(settleMs, lastRunAt + minGapMs - Date.now()));
  };
  const onActivity = (event) => {
    if (event.detail?.area === area) schedule();
  };
  window.addEventListener(LIVE_ACTIVITY_EVENT, onActivity);
  window.addEventListener(LIVE_CONNECTION_RESTORED_EVENT, schedule);
  return () => {
    clearTimeout(timer);
    window.removeEventListener(LIVE_ACTIVITY_EVENT, onActivity);
    window.removeEventListener(LIVE_CONNECTION_RESTORED_EVENT, schedule);
  };
}
