// People's road reports: which one to ask about, and how the map's look-ahead
// and "Find another route" see them.

import { areaLocationDistanceMeters } from "./areaLocationTracking.js";
import { roadSteps, turnBetween } from "./roadSquares.js";

export const ROAD_REPORT_KINDS = ["traffic", "accident", "closed"];

const ASK_WITHIN_METERS = 70;
const ASK_MAX_ACCURACY = 50;

/** The report the person is passing now, not their own and not asked before. */
export function reportToAskAbout(reports, fix, asked = new Set()) {
  if (!fix || !(fix.accuracy <= ASK_MAX_ACCURACY)) return null;
  const now = Date.now();
  return reports.find((report) => !report.mine && !report.answered && !asked.has(report.id) && report.expiresAt > now
    && areaLocationDistanceMeters(fix, report) <= ASK_WITHIN_METERS
    // Traffic on the other side of the road is not theirs to judge.
    && !(report.kind === "traffic" && report.heading != null && fix.heading != null && turnBetween(report.heading, fix.heading) > 60)) || null;
}

/** As the signals the map checks a route against (detectTrafficAhead). */
export function asRoadSignals(reports, titleFor) {
  return reports.map((report) => ({
    id: report.id,
    type: { traffic: "traffic", accident: "accident", closed: "road_block" }[report.kind],
    title: titleFor(report.kind),
    severity: report.confirmed ? "high" : "medium",
    status: "verified",
    lat: report.lat,
    lng: report.lng,
    radiusMeters: 80,
    roadReport: report,
  }));
}

export function minutesSince(at, now = Date.now()) {
  return Math.max(0, Math.round((now - at) / 60_000));
}

const ON_ROAD_METERS = 45;
const SHOW_AROUND_METERS = { traffic: 150, accident: 90, closed: 60 };
const stepsOfLine = new WeakMap();

/**
 * Where a report lies on a route and still ahead of the person, or null:
 * { aheadMeters, segment, geometry }, geometry being the road around it.
 */
export function reportOnRoute(report, coordinates, traveledMeters = 0) {
  if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
  if (!stepsOfLine.has(coordinates)) stepsOfLine.set(coordinates, roadSteps(coordinates));
  const steps = stepsOfLine.get(coordinates);
  let nearest = null;
  let least = ON_ROAD_METERS;
  for (const step of steps) {
    if (step.start + step.meters < traveledMeters) continue;
    if (report.kind === "traffic" && report.heading != null && turnBetween(step.bearing, report.heading) > 60) continue;
    const meters = areaLocationDistanceMeters(step, report);
    if (meters <= least) {
      least = meters;
      nearest = step;
    }
  }
  if (!nearest) return null;
  const reach = SHOW_AROUND_METERS[report.kind] || 90;
  const around = steps.filter((step) => Math.abs(step.start - nearest.start) <= reach).map((step) => [step.lng, step.lat]);
  return {
    aheadMeters: Math.max(0, nearest.start - traveledMeters),
    segment: nearest.segment,
    geometry: around.length >= 2 ? { type: "LineString", coordinates: around } : null,
  };
}
