import assert from "node:assert/strict";
import test from "node:test";

import {
  DASHBOARD_RESUME_AFTER_MS,
  holdDashboardResume,
  isDashboardResumeHeld,
  LONG_AWAY_MINUTES,
  onDashboardResumeHoldChange,
  resolveResumeDashboard,
  SHORT_AWAY_MINUTES,
  shouldRefreshOnReturn,
  shouldResetToDashboard,
} from "./dashboardResume.js";

const MINUTE = 60 * 1000;

test("30 minutes or more in the background resets to a dashboard; less keeps the screen", () => {
  assert.equal(LONG_AWAY_MINUTES, 30);
  assert.equal(DASHBOARD_RESUME_AFTER_MS, 30 * MINUTE);
  assert.equal(shouldResetToDashboard(29 * MINUTE, { held: false }), false);
  assert.equal(shouldResetToDashboard(30 * MINUTE, { held: false }), true);
  assert.equal(shouldResetToDashboard(3 * 60 * MINUTE, { held: false }), true);
  assert.equal(shouldResetToDashboard(Number.NaN, { held: false }), false);
});

test("5 minutes or more away refreshes the main screen; less leaves it alone", () => {
  assert.equal(SHORT_AWAY_MINUTES, 5);
  assert.equal(shouldRefreshOnReturn(4 * MINUTE, { held: false }), false);
  assert.equal(shouldRefreshOnReturn(5 * MINUTE, { held: false }), true);
  assert.equal(shouldRefreshOnReturn(29 * MINUTE, { held: false }), true);
  assert.equal(shouldRefreshOnReturn(10 * MINUTE, { held: true }), false);
  assert.equal(shouldRefreshOnReturn(Number.NaN, { held: false }), false);
});

test("live trips and navigation hold the reset off until they end", () => {
  assert.equal(isDashboardResumeHeld(), false);
  const releaseTrip = holdDashboardResume("operator-active-trip");
  const releaseNav = holdDashboardResume("area-view-navigation");
  assert.equal(shouldResetToDashboard(60 * MINUTE), false);
  releaseTrip();
  assert.equal(isDashboardResumeHeld(), true);
  releaseNav();
  assert.equal(isDashboardResumeHeld(), false);
  assert.equal(shouldResetToDashboard(60 * MINUTE), true);
});

test("the dashboard is the explicit default, else the onboarding choice, else Explore", () => {
  assert.equal(resolveResumeDashboard({ explicitDefault: "transport", primarySurface: "marketplace" }), "transport");
  assert.equal(resolveResumeDashboard({ explicitDefault: "", primarySurface: "marketplace" }), "marketplace");
  assert.equal(resolveResumeDashboard({ primarySurface: "urmall" }), "marketplace");
  assert.equal(resolveResumeDashboard({ primarySurface: "urride" }), "transport");
  assert.equal(resolveResumeDashboard({ explicitDefault: "settings", primarySurface: "messages" }), "explore");
  assert.equal(resolveResumeDashboard(), "explore");
});

test("hold changes are reported once when the first hold starts and once when the last ends", () => {
  const seen = [];
  const stop = onDashboardResumeHoldChange((held) => seen.push(held));
  const releaseTrip = holdDashboardResume("operator-active-trip");
  const releaseNav = holdDashboardResume("area-view-navigation");
  releaseTrip();
  releaseTrip();
  releaseNav();
  stop();
  assert.deepEqual(seen, [true, false]);
});
