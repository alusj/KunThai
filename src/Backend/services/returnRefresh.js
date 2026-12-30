// Back in KunThai after a few minutes: the main screen in front shows its
// skeleton, gets everything new, then shows it. (Away a long time, the phone
// apps start fresh under the logo instead: dashboardResume.js.)
//
// Each list on a main screen says how it refreshes (onReturnRefresh, or the
// useReturnRefresh hook) under the name of the screen it is on:
//   "UrFeed", "Connections"      two of Explore's tabs
//   "marketplace", "transport"   UrMall's and UrRide's own screens
// Swip never shows one (the user's rule, 2026-12-29): the clip that was on
// plays on at once, and new clips come in behind it (useExploreFeed's quiet
// refresh, steadyOrder.js).

// Long enough that the skeleton is seen, never a flash.
export const RETURN_SKELETON_MIN_MS = 600;
// On a slow connection what was there before comes back after this, and the
// new content arrives in its own time.
export const RETURN_SKELETON_MAX_MS = 5000;

const refreshers = new Map();
// Explore tells which of its tabs is in front with nothing open over it.
let exploreTab = "";

export function onReturnRefresh(surface, refresh) {
  const own = refreshers.get(surface) || new Set();
  own.add(refresh);
  refreshers.set(surface, own);
  return () => {
    own.delete(refresh);
    if (!own.size && refreshers.get(surface) === own) refreshers.delete(surface);
  };
}

export function setExploreTabInFront(tab) {
  exploreTab = tab || "";
}

export function showsReturnSkeleton(surface) {
  return Boolean(surface) && surface !== "Swip";
}

// The main screen in front, or "" while something else is (a chat, a form, a
// menu): that stays exactly as it was left.
export function returnSurface({ page, innerScreenOpen = false }) {
  if (page === "explore") return exploreTab;
  if (innerScreenOpen) return "";
  return page === "marketplace" || page === "transport" ? page : "";
}

// A sheet or box open over the main screen, or a field being typed in.
export function isPersonBusy(doc = typeof document === "undefined" ? null : document) {
  if (!doc) return false;
  const field = doc.activeElement;
  if (field && (field.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(field.tagName || ""))) return true;
  return Boolean(doc.querySelector('[role="dialog"][aria-modal="true"]'));
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Refreshes everything on `surface`. Settles when it has all answered, but
// not before `minMs` and not after `maxMs`. Each refresher is given
// `covered()`: false once the skeleton has gone, when it must no longer move
// what the person is looking at.
export async function runReturnRefresh(surface, { minMs = RETURN_SKELETON_MIN_MS, maxMs = RETURN_SKELETON_MAX_MS } = {}) {
  let over = false;
  const context = { covered: () => !over };
  const work = Array.from(refreshers.get(surface) || [], async (refresh) => refresh(context));
  await Promise.all([pause(minMs), Promise.race([Promise.allSettled(work), pause(maxMs)])]);
  over = true;
}
