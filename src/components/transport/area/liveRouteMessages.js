// What KunThai says about the traffic on a live route, from the traffic levels
// that come with it. Only facts the answer holds: `kind` picks the words
// (i18n/liveRouting.js), `aheadMeters` is how far the slow stretch is, and
// `addsMinutes` how much longer it takes than the clear parts of this road.

import { hasLiveTraffic } from "./liveRouteUpdates.js";
import { trafficRuns } from "./trafficFlightPlan.js";

// Shorter slow bits (a junction, a light) are part of any drive.
const WORTH_SAYING = { heavy: { meters: 80, seconds: 30 }, slow: { meters: 200, seconds: 45 } };
// Clear parts shorter than this say nothing about the road's usual speed.
const CLEAR_SAMPLE_METERS = 300;

function clearSpeed(runs) {
  const clear = runs.filter((run) => run.level === "clear" && run.seconds > 0);
  const meters = clear.reduce((sum, run) => sum + run.toMeters - run.fromMeters, 0);
  const seconds = clear.reduce((sum, run) => sum + run.seconds, 0);
  return meters >= CLEAR_SAMPLE_METERS ? meters / seconds : 0;
}

/** { kind: "heavy"|"slow"|"clear"|"partly"|"none", aheadMeters, addsMinutes, run } */
export function describeTraffic(route, { traveledMeters = 0 } = {}) {
  if (!hasLiveTraffic(route)) return { kind: "none" };
  const all = trafficRuns(route);
  const runs = all.filter((run) => run.toMeters > traveledMeters + 20);
  for (const level of ["heavy", "slow"]) {
    const run = runs.find((item) => item.level === level
      && item.toMeters - item.fromMeters >= WORTH_SAYING[level].meters
      && item.seconds >= WORTH_SAYING[level].seconds);
    if (!run) continue;
    const speed = clearSpeed(all);
    const extra = speed ? run.seconds - (run.toMeters - run.fromMeters) / speed : 0;
    return { kind: level, aheadMeters: Math.max(0, run.fromMeters - traveledMeters), addsMinutes: Math.round(extra / 60), run };
  }
  const length = runs.reduce((sum, run) => sum + run.toMeters - run.fromMeters, 0);
  const known = runs.reduce((sum, run) => sum + (run.level === "unknown" ? 0 : run.toMeters - run.fromMeters), 0);
  return { kind: length > 0 && known / length >= 0.6 ? "clear" : "partly" };
}

/** After a refresh: is there something new to say? */
export function trafficNews(before, after) {
  if (!after || after.kind === "none") return false;
  if (before?.kind !== after.kind) return !(before?.kind === "clear" && after.kind === "partly") && !(before?.kind === "partly" && after.kind === "clear");
  return after.kind === "heavy" && (after.addsMinutes || 0) - (before.addsMinutes || 0) >= 3;
}
