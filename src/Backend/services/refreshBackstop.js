// When a badge or notification list should reload on a timer.
//
// The notification bell and the UrMall/UrRide badges get every change through
// live updates (Supabase Realtime): a new order, message, notification or trip
// reloads them at once. Their timers only cover what live updates can miss,
// such as a dropped connection. On 2026-12-20 those timers still reloaded
// everything every 20-30 seconds on every open phone, about 38 database
// requests a time, which was most of KunThai's API traffic.
//
// So the timer keeps ticking, but a tick only reloads when the last reload is
// old enough: 2 minutes while live updates are connected, 1 minute while they
// are not. A few things have no live updates (UrMall seller activity, UrRide
// operator documents and reviews), so 2 minutes is as long as those wait.
// Live events, opening the app and the person's own actions still reload
// straight away.

export const BACKSTOP_LIVE_MS = 2 * 60_000;
export const BACKSTOP_NOT_LIVE_MS = 60_000;

export function backstopDue({ lastRefreshAt = 0, liveConnected = false, now = Date.now() } = {}) {
  const last = Number(lastRefreshAt) || 0;
  if (!last) return true;
  const gap = liveConnected ? BACKSTOP_LIVE_MS : BACKSTOP_NOT_LIVE_MS;
  return now - last >= gap;
}

// Follows a Realtime channel's status. onReconnected runs when the channel
// comes back after a drop, because events sent while it was down never arrive.
export function createLiveStatusTracker({ onReconnected } = {}) {
  let connected = false;
  let everConnected = false;
  return {
    isConnected: () => connected,
    handleStatus(status) {
      const nowConnected = status === "SUBSCRIBED";
      const reconnected = nowConnected && !connected && everConnected;
      connected = nowConnected;
      if (nowConnected) everConnected = true;
      if (reconnected) onReconnected?.();
    },
  };
}
