// Live traffic on a route as something to look at: its stretches by colour,
// and the switch-on animation's timing (trafficFlight.js draws it). The map
// flies along the road, slower where the traffic is, then shows it all.

import { cumulativeMeters } from "./routeRevealPath.js";
import { hasLiveTraffic } from "./liveRouteUpdates.js";

export const TRAFFIC_COLORS = { clear: "#16a34a", slow: "#facc15", heavy: "#dc2626", unknown: "#8a9891" };
const LEVEL = { low: "clear", moderate: "slow", heavy: "heavy", severe: "heavy" };

// Fractions follow the line as MapLibre draws it (line-progress is measured on
// the flat map), so the light and the colours never drift apart on long roads.
function mapLengths(coordinates) {
  const y = (lat) => Math.log(Math.tan(Math.PI / 4 + (Math.max(-85, Math.min(85, lat)) * Math.PI) / 360)) * (180 / Math.PI);
  let total = 0;
  return coordinates.map((point, index) => {
    if (index) {
      const before = coordinates[index - 1];
      total += Math.hypot(point[0] - before[0], y(point[1]) - y(before[1]));
    }
    return total;
  });
}

/**
 * The route cut where the traffic changes:
 * [{ level, from, to, fromMeters, toMeters, toIndex, seconds }], from and to
 * being fractions of the line. Empty without live traffic.
 */
export function trafficRuns(route) {
  const coordinates = route?.geometry?.coordinates || [];
  const levels = route?.congestion;
  if (!hasLiveTraffic(route) || levels?.length !== coordinates.length - 1) return [];
  const along = mapLengths(coordinates);
  const meters = cumulativeMeters(coordinates);
  const total = along[along.length - 1];
  if (!(total > 0)) return [];

  const runs = [];
  levels.forEach((raw, index) => {
    const level = LEVEL[raw] || "unknown";
    const last = runs[runs.length - 1];
    const seconds = Number(route.segmentSeconds?.[index]) || 0;
    if (last?.level === level) {
      Object.assign(last, { to: along[index + 1] / total, toMeters: meters[index + 1], toIndex: index + 1, seconds: last.seconds + seconds });
    } else {
      runs.push({ level, from: along[index] / total, to: along[index + 1] / total, fromMeters: meters[index], toMeters: meters[index + 1], toIndex: index + 1, seconds });
    }
  });

  // Gaps and specks too short to see join the stretch before them; a heavy
  // one stays unless it is only a few metres.
  return runs.reduce((kept, run) => {
    const length = run.toMeters - run.fromMeters;
    const last = kept[kept.length - 1];
    const speck = run.level === "heavy" ? length < 30 : length < 60 || run.to - run.from < 0.006;
    if (last && (speck || last.level === run.level)) {
      Object.assign(last, { to: run.to, toMeters: run.toMeters, toIndex: run.toIndex, seconds: last.seconds + run.seconds });
    } else {
      kept.push({ ...run });
    }
    return kept;
  }, []);
}

/** Everything but the clear parts, to paint over the route's own green. */
export function trafficFeatures(route) {
  const coordinates = route?.geometry?.coordinates || [];
  let index = 0;
  const features = trafficRuns(route).flatMap((run) => {
    const line = coordinates.slice(index, run.toIndex + 1);
    index = run.toIndex;
    return run.level === "clear" || line.length < 2
      ? []
      : [{ type: "Feature", properties: { level: run.level }, geometry: { type: "LineString", coordinates: line } }];
  });
  return { type: "FeatureCollection", features };
}

// Milliseconds: to the person, along the road, back out to the whole route.
export const FLIGHT = { inMs: 1000, runMs: 3300, outMs: 1100, settleAfterMs: 500 };

const PACE = { heavy: 2.3, slow: 1.5 };
const PACE_STEPS = 200;

/** Where along the road (0 to 1) the light is at each moment (0 to 1) of the run. */
export function flightPace(runs) {
  const table = [0];
  let sum = 0;
  for (let step = 1; step <= PACE_STEPS; step += 1) {
    const at = step / PACE_STEPS;
    const level = (runs.find((run) => at <= run.to) || runs[runs.length - 1])?.level;
    // Longer in traffic, and a gentle start and end.
    sum += (PACE[level] || 1) * (1 + 1.1 * (Math.abs(at - 0.5) * 2) ** 6);
    table.push(sum);
  }
  return (moment) => {
    const target = Math.max(0, Math.min(1, moment)) * sum;
    if (target <= 0) return 0;
    let step = 1;
    while (step < PACE_STEPS && table[step] < target) step += 1;
    return (step - 1 + (target - table[step - 1]) / (table[step] - table[step - 1])) / PACE_STEPS;
  };
}

/** The line's colours with the light at `shown`: traffic behind it, grey ahead. */
export function trafficGradient(runs, shown = 1) {
  const stops = [];
  let first = TRAFFIC_COLORS.unknown;
  runs.forEach((run, index) => {
    if (run.from >= shown) return;
    if (index === 0) first = TRAFFIC_COLORS[run.level];
    else stops.push(run.from, TRAFFIC_COLORS[run.level]);
  });
  if (shown <= 0) first = TRAFFIC_COLORS.unknown;
  else if (shown < 1) stops.push(shown, TRAFFIC_COLORS.unknown);
  // A step needs at least one stop, and every stop after the one before.
  if (!stops.length) stops.push(0.5, first);
  return ["step", ["line-progress"], first, ...stops];
}

const clamp = (value) => Math.max(0, Math.min(1, value));
const mix = (a, b, amount) => a + (b - a) * amount;
export function easeFlight(value) {
  const x = clamp(value);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

/**
 * The camera at `ms`: from where it was, close in over `point` (the light, or
 * the start while closing in), then out to the whole route. Cameras are
 * { center: [lng, lat], zoom, pitch, bearing }.
 */
export function flightCamera(ms, { from, over, nearZoom, point }) {
  const closing = easeFlight(ms / FLIGHT.inMs);
  const leaving = easeFlight((ms - FLIGHT.inMs - FLIGHT.runMs) / FLIGHT.outMs);
  const near = closing * (1 - leaving);
  const wide = ms < FLIGHT.inMs ? from : over;
  return {
    center: [mix(wide.center[0], point[0], near), mix(wide.center[1], point[1], near)],
    zoom: mix(wide.zoom, nearZoom, near),
    pitch: mix(from.pitch || 0, 0, closing),
    bearing: mix(from.bearing || 0, 0, closing),
  };
}

/** Close enough to read the road, and the same speed on screen for any length. */
export function nearZoomFor(overZoom) {
  return Math.max(overZoom, Math.min(17.2, overZoom + 2));
}

/** [lng, lat] at a fraction of the line, as MapLibre measures it. */
export function pointOnLine(coordinates) {
  const along = mapLengths(coordinates);
  const total = along[along.length - 1];
  return (fraction) => {
    const target = clamp(fraction) * total;
    let index = 1;
    while (index < along.length - 1 && along[index] < target) index += 1;
    const span = along[index] - along[index - 1];
    const part = span > 0 ? (target - along[index - 1]) / span : 1;
    const [a, b] = [coordinates[index - 1], coordinates[index]];
    return [mix(a[0], b[0], part), mix(a[1], b[1], part)];
  };
}
