// KunThai's own traffic on a route: the speeds of other phones and people's
// reports (migration 20270119093700) as the same levels a live route has, so
// the colours, the bar, the animation and the messages are the same. Only for
// roads KunThai found itself: a route of the live route service keeps its own.

import { roadSteps, squaresOfStep, turnBetween, DIRECTION_DEGREES } from "./roadSquares.js";
import { areaLocationDistanceMeters } from "./areaLocationTracking.js";

const LEVELS = ["unknown", "low", "moderate", "heavy"];
// Traffic further ahead than this will have changed by the time they get there.
export const OWN_TRAFFIC_WINDOW_M = 60_000;
const MAX_SQUARES = 1200;
// A road measured this far off the way the route goes is another road.
const SAME_WAY_DEGREES = 34;
// What one phone alone says about a slow road counts only along this much.
const LONE_PHONE_METERS = 250;
// With less of the road known, and nothing slow on it, there is nothing to show.
const WORTH_SHOWING = 0.3;
const SLOW_WORTH_METERS = 60;
const REPORT_BESIDE_METERS = 45;
const REPORT_REACH_METERS = { traffic: 150, accident: 100, closed: 50 };

/** Where on a long route the look-up starts, for someone this far along it. */
export function trafficWindowStart(totalMeters, traveledMeters = 0) {
  return totalMeters > OWN_TRAFFIC_WINDOW_M ? Math.max(0, traveledMeters - 500) : 0;
}

/** The squares to ask for: [x, y, x, y, ...]. */
export function squaresOnRoute(route, { fromMeters = 0 } = {}) {
  const found = new Set();
  for (const step of roadSteps(route?.geometry?.coordinates, { fromMeters, maxMeters: OWN_TRAFFIC_WINDOW_M })) {
    for (const { x, y } of squaresOfStep(step)) found.add(`${x},${y}`);
    if (found.size >= MAX_SQUARES) break;
  }
  return [...found].slice(0, MAX_SQUARES).flatMap((key) => key.split(",").map(Number));
}

/** The route as it was before KunThai's traffic was put on it. */
export function withoutOwnTraffic(route) {
  if (!route?.ownTraffic) return route;
  const { ownTraffic: _own, knownShare: _known, reportedParts: _reported, plainSeconds, plainLine, congestion: _levels, segmentSeconds: _seconds, ...plain } = route;
  return { ...plain, geometry: { ...plain.geometry, coordinates: plainLine }, durationSeconds: plainSeconds };
}

const metersOf = (a, b) => areaLocationDistanceMeters({ lng: a[0], lat: a[1] }, { lng: b[0], lat: b[1] });

/** The stretch of `after` that holds the start of stretch `index` of `before`. */
export function segmentAtSamePlace(before = [], index = 0, after = []) {
  let target = 0;
  for (let n = 0; n < Math.min(index, before.length - 1); n += 1) target += metersOf(before[n], before[n + 1]);
  let along = 0;
  for (let n = 0; n < after.length - 1; n += 1) {
    along += metersOf(after[n], after[n + 1]);
    if (along > target + 0.5) return n;
  }
  return Math.max(0, after.length - 2);
}

// What is known about one step: the square under it first, then beside it.
function speedAt(step, speeds) {
  let best = null;
  for (const { x, y } of squaresOfStep(step)) {
    for (const row of speeds.get(`${x},${y}`) || []) {
      const turn = turnBetween(row.dir * DIRECTION_DEGREES, step.bearing);
      if (turn > SAME_WAY_DEGREES) continue;
      if (!best || (best.few && !row.few) || (best.few === row.few && turn < best.turn)) best = { ...row, turn };
    }
    if (best && !best.few) break;
  }
  return best;
}

// A slow square seen by one phone alone may be a bus stop or a red light.
function dropLoneStops(steps) {
  for (let index = 0; index < steps.length; index += 1) {
    if (!(steps[index].few && steps[index].level > 1)) continue;
    let end = index;
    let meters = 0;
    while (end < steps.length && steps[end].few && steps[end].level > 1) {
      meters += steps[end].meters;
      end += 1;
    }
    if (meters < LONE_PHONE_METERS) {
      for (let step = index; step < end; step += 1) Object.assign(steps[step], { level: 0, kmh: 0 });
    }
    index = end;
  }
}

function addReports(steps, reports) {
  for (const report of reports) {
    const sameWay = (step) => report.kind !== "traffic" || report.heading == null || turnBetween(step.bearing, report.heading) <= 60;
    let nearest = null;
    let least = REPORT_BESIDE_METERS;
    for (const step of steps) {
      const meters = areaLocationDistanceMeters(step, report);
      if (meters <= least && sameWay(step)) {
        least = meters;
        nearest = step;
      }
    }
    if (!nearest) continue;
    const reach = REPORT_REACH_METERS[report.kind] || 100;
    for (const step of steps) {
      if (Math.abs(step.start - nearest.start) > reach || !sameWay(step)) continue;
      if (report.kind !== "traffic" && step.level < 2) step.reported = true;
      // Several phones moving freely know better than one person's report.
      if (report.confirmed) step.level = 3;
      else if (step.level !== 1 || step.few) step.level = Math.max(step.level, 2);
    }
  }
}

/**
 * The route with what KunThai knows about its traffic, or as it was when that
 * is too little to show. `answer`: { speeds: [[x, y, dir, level, kmh, few]],
 * reports: [{ kind, lat, lng, heading, confirmed }] }.
 */
export function withOwnTraffic(route, answer, { fromMeters = 0 } = {}) {
  const plain = withoutOwnTraffic(route);
  const line = plain?.geometry?.coordinates || [];
  if (line.length < 2 || plain.approximate || plain.provider === "mapbox") return plain;

  const speeds = new Map();
  for (const [x, y, dir, level, kmh, few] of answer?.speeds || []) {
    const key = `${x},${y}`;
    if (!speeds.has(key)) speeds.set(key, []);
    speeds.get(key).push({ dir, level, kmh, few: few === 1 });
  }
  const steps = roadSteps(line, { fromMeters, maxMeters: OWN_TRAFFIC_WINDOW_M })
    .map((step) => {
      const known = speedAt(step, speeds);
      return { ...step, level: known?.level || 0, kmh: known?.kmh || 0, few: Boolean(known?.few) };
    });
  dropLoneStops(steps);
  addReports(steps, answer?.reports || []);

  const sum = (list) => list.reduce((total, step) => total + step.meters, 0);
  const whole = sum(steps);
  const knownShare = whole > 0 ? sum(steps.filter((step) => step.level > 0)) / whole : 0;
  if (knownShare < WORTH_SHOWING && sum(steps.filter((step) => step.level > 1)) < SLOW_WORTH_METERS) return plain;

  // The line gets a new point only where the traffic changes between two.
  const bySegment = new Map();
  for (const step of steps) {
    if (!bySegment.has(step.segment)) bySegment.set(step.segment, []);
    bySegment.get(step.segment).push(step);
  }
  const lengths = line.slice(0, -1).map((point, index) => metersOf(point, line[index + 1]));
  const pace = plain.durationSeconds / (lengths.reduce((total, meters) => total + meters, 0) || 1);
  const coordinates = [line[0]];
  const congestion = [];
  const segmentSeconds = [];
  const add = (point, level, seconds) => {
    coordinates.push(point);
    congestion.push(LEVELS[level]);
    segmentSeconds.push(seconds);
  };
  for (let segment = 0; segment < line.length - 1; segment += 1) {
    const [a, b] = [line[segment], line[segment + 1]];
    const parts = bySegment.get(segment) || [];
    if (!parts.length) {
      add(b, 0, lengths[segment] * pace);
      continue;
    }
    let seconds = 0;
    parts.forEach((step, index) => {
      const usual = step.meters * pace;
      // A slow stretch takes as long as it takes the phones on it.
      seconds += step.level > 1 && step.kmh > 0 ? Math.max(usual, step.meters / (step.kmh / 3.6)) : usual;
      const next = parts[index + 1];
      if (next && next.level === step.level) return;
      add(next ? [a[0] + (b[0] - a[0]) * step.to, a[1] + (b[1] - a[1]) * step.to] : b, step.level, seconds);
      seconds = 0;
    });
  }
  return {
    ...plain,
    geometry: { ...plain.geometry, coordinates },
    congestion,
    segmentSeconds,
    durationSeconds: segmentSeconds.reduce((total, value) => total + value, 0),
    plainSeconds: plain.durationSeconds,
    plainLine: line,
    ownTraffic: true,
    knownShare,
    // Red or yellow for an accident or a closed road, not for slow traffic.
    reportedParts: steps.filter((step) => step.reported).map((step) => [step.start, step.start + step.meters]),
  };
}

/** Has anything changed that the map or the time would show? */
export function sameOwnTraffic(a, b) {
  if (Boolean(a?.ownTraffic) !== Boolean(b?.ownTraffic)) return false;
  if (!a?.ownTraffic) return true;
  return Math.abs(a.durationSeconds - b.durationSeconds) < 30
    && a.congestion.length === b.congestion.length
    && a.congestion.every((level, index) => level === b.congestion[index]);
}
