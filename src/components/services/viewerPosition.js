// Where this phone is, for a map that must show the person and the place (or
// person) they are looking at together.
//
// A new GPS watch can stay silent for a long time: indoors, or on an iPhone
// where another map already runs one (iOS then says nothing more until the
// phone moves). Only the other pin was on the map meanwhile. So the pin comes
// up at once from what the phone already knows, and GPS makes it exact:
//   1. the last place KunThai saw this phone (`live: false` when it is old)
//   2. the phone's own quick answer (a recent fix, or the network's)
//   3. the GPS watch, started again when it fails

import { cacheAreaViewPosition, readAreaViewCache } from "../../Backend/services/areaViewCacheService.js";
import { readCachedBuyerLocation } from "../../Backend/utils/buyerLocationContext.js";

// Seen this recently, the person is still about there.
const STILL_THERE_MS = 2 * 60 * 1000;
const QUICK_FIX = { enableHighAccuracy: false, maximumAge: 5 * 60 * 1000, timeout: 12_000 };
const GPS_WATCH = { enableHighAccuracy: true, maximumAge: 5000, timeout: 30_000 };
const RETRY_MS = 4000;
const GIVE_UP_LOOKING_MS = 15_000;
const KEEP_EVERY_MS = 15_000;
const DENIED = 1;

// { lat, lng, at } or null.
export function lastKnownPosition({ area = readAreaViewCache({ allowStale: true }), buyer = readCachedBuyerLocation() } = {}) {
  const seen = [];
  if (area?.position) seen.push({ lat: Number(area.position.lat), lng: Number(area.position.lng), at: Number(area.positionSavedAt) || 0 });
  if (buyer) seen.push({ lat: Number(buyer.latitude), lng: Number(buyer.longitude), at: Number(buyer.ts) || 0 });
  return seen
    .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng))
    .sort((first, second) => second.at - first.at)[0] || null;
}

// onPosition({ lat, lng, live, position }): `position` is the phone's own
//   reading (null for the last known place).
// onProblem("denied" | "unavailable" | ""): why there is no live position;
//   "" once there is one.
// Returns { retry, stop }.
export function watchViewerPosition({
  onPosition,
  onProblem = () => {},
  geolocation = typeof navigator === "undefined" ? null : navigator.geolocation,
  lastKnown = lastKnownPosition(),
  keep = cacheAreaViewPosition,
}) {
  let stopped = false;
  let live = false;
  let watchId = null;
  let retryTimer = null;
  let lookingTimer = null;
  let keptAt = 0;
  let problem = "";

  function tell(next) {
    if (stopped || next === problem) return;
    problem = next;
    onProblem(next);
  }

  function take(position) {
    const lat = Number(position?.coords?.latitude);
    const lng = Number(position?.coords?.longitude);
    if (stopped || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
    live = true;
    clearTimeout(lookingTimer);
    tell("");
    if (Date.now() - keptAt >= KEEP_EVERY_MS) {
      keptAt = Date.now();
      keep({ lat, lng, accuracy: position.coords.accuracy });
    }
    onPosition({ lat, lng, live: true, position });
  }

  function clear() {
    clearTimeout(retryTimer);
    clearTimeout(lookingTimer);
    if (watchId !== null) geolocation.clearWatch(watchId);
    watchId = null;
  }

  function look() {
    if (stopped) return;
    clear();
    if (!live) lookingTimer = setTimeout(() => { if (!live) tell("unavailable"); }, GIVE_UP_LOOKING_MS);
    geolocation.getCurrentPosition(
      (position) => { if (!live) take(position); },
      (error) => { if (!live && error?.code === DENIED) tell("denied"); },
      QUICK_FIX,
    );
    watchId = geolocation.watchPosition(take, (error) => {
      if (stopped) return;
      if (error?.code === DENIED) {
        live = false;
        clear();
        tell("denied");
        return;
      }
      if (!live) tell("unavailable");
      clearTimeout(retryTimer);
      retryTimer = setTimeout(look, RETRY_MS);
    }, GPS_WATCH);
  }

  if (lastKnown) {
    onPosition({ lat: lastKnown.lat, lng: lastKnown.lng, live: Date.now() - lastKnown.at <= STILL_THERE_MS, position: null });
  }
  if (geolocation) look();
  else tell("unavailable");

  // Location turned on in Settings, or the connection back: look again.
  const again = () => {
    if (typeof document === "undefined" || document.visibilityState === "visible") look();
  };
  if (geolocation && typeof document !== "undefined") document.addEventListener("visibilitychange", again);

  return {
    retry: () => { if (geolocation) { tell(""); look(); } },
    stop() {
      stopped = true;
      if (geolocation) clear();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", again);
    },
  };
}
