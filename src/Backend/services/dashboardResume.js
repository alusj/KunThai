// When KunThai comes back from a long time in the background it should open on
// a main dashboard (Explore, UrMall or UrRide), not on whatever inner screen
// (messages, settings, a profile...) happened to be open. Short interruptions
// keep the current screen.
//
// Screens that must survive any interruption — live Area View navigation, an
// operator's or passenger's trip in progress — place a hold while active.

// The one setting for "a long time away" (2026-12-18, was 15 minutes). Back
// after this long, the phone apps show the KunThai splash once and start
// fresh on a main dashboard (longAwayRestart.js, which also tells the native
// side); the website opens a main dashboard. Shorter breaks carry on where
// they were and refresh their data quietly.
export const LONG_AWAY_MINUTES = 30;
export const DASHBOARD_RESUME_AFTER_MS = LONG_AWAY_MINUTES * 60 * 1000;

const MAIN_DASHBOARDS = ["explore", "marketplace", "transport"];
const holds = new Map();
let nextHoldId = 1;
const holdListeners = new Set();

function notifyHoldChange() {
  const held = holds.size > 0;
  holdListeners.forEach((listener) => {
    try {
      listener(held);
    } catch {
      // A listener's failure never stops a hold.
    }
  });
}

// Called with true / false whenever a hold starts or the last one ends.
export function onDashboardResumeHoldChange(listener) {
  holdListeners.add(listener);
  return () => holdListeners.delete(listener);
}

// Prevent the reset while `reason` is in progress. Returns a release function.
export function holdDashboardResume(reason = "screen") {
  const id = nextHoldId++;
  const wasHeld = holds.size > 0;
  holds.set(id, reason);
  if (!wasHeld) notifyHoldChange();
  return () => {
    if (!holds.delete(id)) return;
    if (holds.size === 0) notifyHoldChange();
  };
}

export function isDashboardResumeHeld() {
  return holds.size > 0;
}

export function shouldResetToDashboard(awayMs, { held = isDashboardResumeHeld() } = {}) {
  return !held && Number.isFinite(awayMs) && awayMs >= DASHBOARD_RESUME_AFTER_MS;
}

// The person's explicit default dashboard, else the one they chose while
// onboarding, else Explore.
export function resolveResumeDashboard({ explicitDefault = "", primarySurface = "" } = {}) {
  if (MAIN_DASHBOARDS.includes(explicitDefault)) return explicitDefault;
  const chosen = String(primarySurface || "").toLowerCase();
  if (chosen === "urmall") return "marketplace";
  if (chosen === "urride") return "transport";
  if (MAIN_DASHBOARDS.includes(chosen)) return chosen;
  return "explore";
}
