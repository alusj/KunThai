import assert from "node:assert/strict";
import test from "node:test";

import {
  BACKSTOP_LIVE_MS,
  BACKSTOP_NOT_LIVE_MS,
  backstopDue,
  createLiveStatusTracker,
} from "./refreshBackstop.js";

test("with live updates connected, the timer reloads every 2 minutes at most", () => {
  const now = 1_000_000_000;
  assert.equal(backstopDue({ lastRefreshAt: now - 20_000, liveConnected: true, now }), false);
  assert.equal(backstopDue({ lastRefreshAt: now - BACKSTOP_LIVE_MS + 1, liveConnected: true, now }), false);
  assert.equal(backstopDue({ lastRefreshAt: now - BACKSTOP_LIVE_MS, liveConnected: true, now }), true);
});

test("without live updates, the timer reloads every minute", () => {
  const now = 1_000_000_000;
  assert.equal(backstopDue({ lastRefreshAt: now - 30_000, liveConnected: false, now }), false);
  assert.equal(backstopDue({ lastRefreshAt: now - BACKSTOP_NOT_LIVE_MS, liveConnected: false, now }), true);
});

test("a screen that never loaded is due at once", () => {
  assert.equal(backstopDue({ lastRefreshAt: 0, liveConnected: true, now: 5_000 }), true);
});

test("the tracker reloads after a dropped connection comes back, not on the first join", () => {
  let reloads = 0;
  const tracker = createLiveStatusTracker({ onReconnected: () => { reloads += 1; } });
  assert.equal(tracker.isConnected(), false);
  tracker.handleStatus("SUBSCRIBED");
  assert.equal(tracker.isConnected(), true);
  assert.equal(reloads, 0);
  tracker.handleStatus("CHANNEL_ERROR");
  assert.equal(tracker.isConnected(), false);
  tracker.handleStatus("TIMED_OUT");
  tracker.handleStatus("SUBSCRIBED");
  assert.equal(tracker.isConnected(), true);
  assert.equal(reloads, 1);
  tracker.handleStatus("SUBSCRIBED");
  assert.equal(reloads, 1);
});
