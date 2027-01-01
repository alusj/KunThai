// Live route updates in Area View: when to ask for fresh traffic, whether the
// new answer is worth changing road for, and the arrival time. Two kinds of
// route know the traffic: the live service's (provider "mapbox"), and roads
// KunThai found itself with its own traffic on them (ownTraffic.js). Every
// other route behaves as before. Colours on the map: trafficFlightPlan.js.

import { areaLocationDistanceMeters } from "./areaLocationTracking.js";

export const LIVE_ROUTE_SETTINGS = {
  refreshMs: 3 * 60 * 1000,
  checkEveryMs: 15 * 1000,
  // About one request for each kilometre, so what live routes cost has a
  // ceiling (live_route_admit counts the same way).
  minMoveMeters: 1000,
  // Live is on but this route came without it (Mapbox was busy): try again.
  retryMs: 60 * 1000,
  // This close, there is no better road left to find.
  minRemainingMeters: 500,
  // Another road is taken only when it is clearly quicker.
  minSavingSeconds: 60,
  minSavingRatio: 0.08,
  // Within this of the drawn line counts as the same road.
  sameRoadMeters: 40,
  sameRoadRatio: 0.9,
  // Faster than this at any time on the trip (~14 km/h) means a vehicle, so the
  // traffic-aware time applies. Slower throughout is someone walking, whose own
  // pace is the honest measure.
  vehicleSpeedMps: 4,
};

/** A route of the live service: it costs a request and uses the person's distance. */
export function isLiveRoute(route) {
  return route?.provider === "mapbox" && !route.approximate;
}

// Mapbox routes everywhere, but not every country or road has traffic. Without
// any, nothing on screen may claim it, and asking again would change nothing.
export function hasLiveTraffic(route) {
  return (isLiveRoute(route) || route?.ownTraffic === true) && Boolean(route.congestion?.some((level) => level !== "unknown"));
}

// `live`: the person has live routing on. `ownRoad`: they chose this road
// over the one live routing gave, so it is not changed for them.
// `mayRetry`: no pause is running after an earlier refusal (routeService.js).
export function shouldRefreshLiveRoute({
  route, live = false, now, lastFetchedAt, movedMeters, remainingMeters,
  visible = true, moving = false, arrived = false, busy = false, onRoute = true, ownRoad = false, mayRetry = true,
}) {
  if (!live || !visible || arrived || busy || !onRoute || ownRoad) return false;
  if (remainingMeters < LIVE_ROUTE_SETTINGS.minRemainingMeters) return false;
  const waited = now - lastFetchedAt;
  if (!isLiveRoute(route)) return mayRetry && waited >= LIVE_ROUTE_SETTINGS.retryMs;
  // The traffic is not known here: asking again would change nothing.
  if (!hasLiveTraffic(route) || !moving) return false;
  return waited >= LIVE_ROUTE_SETTINGS.refreshMs && movedMeters >= LIVE_ROUTE_SETTINGS.minMoveMeters;
}

const toPoint = ([lng, lat]) => ({ lat, lng });

function metersToSegment(point, a, b) {
  const scale = Math.cos((point.lat * Math.PI) / 180);
  // The short way round, for roads that cross the date line (Fiji).
  const x = (c) => (((c[0] - point.lng + 540) % 360) - 180) * scale * 111320;
  const y = (c) => (c[1] - point.lat) * 110540;
  const dx = x(b) - x(a);
  const dy = y(b) - y(a);
  const length = dx * dx + dy * dy;
  const along = length ? Math.max(0, Math.min(1, -(x(a) * dx + y(a) * dy) / length)) : 0;
  return Math.hypot(x(a) + along * dx, y(a) + along * dy);
}

// The stretches of a road filed by map square, so a point is compared with the
// few beside it. Against every stretch, two different 300 km roads held the
// phone for seconds.
const SQUARE_METERS = 250;

function roadSquares(line) {
  const [lng0, lat0] = line[0];
  const scale = Math.cos((lat0 * Math.PI) / 180) * 111320;
  const column = (lng) => Math.floor(((((lng - lng0 + 540) % 360) + 360) % 360 - 180) * scale / SQUARE_METERS);
  const row = (lat) => Math.floor(((lat - lat0) * 110540) / SQUARE_METERS);
  const squares = new Map();
  for (let index = 0; index < line.length - 1; index += 1) {
    const [a, b] = [line[index], line[index + 1]];
    const acrossLng = ((b[0] - a[0] + 540) % 360) - 180;
    const steps = Math.max(1, Math.ceil(areaLocationDistanceMeters(toPoint(a), toPoint(b)) / (SQUARE_METERS / 2)));
    for (let step = 0; step <= steps; step += 1) {
      const key = `${column(a[0] + (acrossLng * step) / steps)}:${row(a[1] + ((b[1] - a[1]) * step) / steps)}`;
      const filed = squares.get(key);
      if (!filed) squares.set(key, [index]);
      else if (filed[filed.length - 1] !== index) filed.push(index);
    }
  }
  return (point) => {
    const [x, y] = [column(point.lng), row(point.lat)];
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (const index of squares.get(`${x + dx}:${y + dy}`) || []) {
          if (metersToSegment(point, line[index], line[index + 1]) <= LIVE_ROUTE_SETTINGS.sameRoadMeters) return true;
        }
      }
    }
    return false;
  };
}

// Is `candidate` the road already drawn? Measured along its length (every
// ~60 m), so one long straight counts for as much as many short bends.
export function followsSameRoad(candidate = [], drawn = []) {
  if (candidate.length < 2 || drawn.length < 2) return false;
  const isOnDrawnRoad = roadSquares(drawn);
  let total = 0;
  let near = 0;
  for (let index = 0; index < candidate.length - 1; index += 1) {
    const [a, b] = [candidate[index], candidate[index + 1]];
    const acrossLng = ((b[0] - a[0] + 540) % 360) - 180;
    const steps = Math.max(1, Math.ceil(areaLocationDistanceMeters(toPoint(a), toPoint(b)) / 60));
    for (let step = 0; step < steps; step += 1) {
      const fraction = (step + 0.5) / steps;
      const point = { lng: a[0] + acrossLng * fraction, lat: a[1] + (b[1] - a[1]) * fraction };
      total += 1;
      if (isOnDrawnRoad(point)) near += 1;
    }
  }
  return near / total >= LIVE_ROUTE_SETTINGS.sameRoadRatio;
}

// Which of the fresh routes to drive. Staying on the drawn road is preferred
// unless another is clearly quicker in the traffic right now; both times come
// from the same fresh answer, so they compare fairly.
// `savedSeconds` is null when the drawn road is no longer among the best.
// `mayChangeRoad: false` (the person is looking at another road) only brings
// the drawn road's own times up to date, or answers null without them.
export function chooseFreshRoute(fresh, drawnCoordinates = [], { mayChangeRoad = true } = {}) {
  const options = [fresh, ...(fresh?.alternatives || [])].filter((route) => route?.geometry?.coordinates?.length >= 2);
  if (!options.length) return null;
  const best = options.reduce((a, b) => (b.durationSeconds < a.durationSeconds ? b : a));
  const current = options.find((route) => followsSameRoad(route.geometry.coordinates, drawnCoordinates));
  if (!current) return mayChangeRoad ? { route: best, changedRoad: true, savedSeconds: null } : null;
  const saving = current.durationSeconds - best.durationSeconds;
  const worthIt = mayChangeRoad && best !== current
    && saving >= LIVE_ROUTE_SETTINGS.minSavingSeconds
    && saving >= current.durationSeconds * LIVE_ROUTE_SETTINGS.minSavingRatio;
  return worthIt
    ? { route: best, changedRoad: true, savedSeconds: saving }
    : { route: current, changedRoad: false, savedSeconds: 0 };
}

// On KunThai's own traffic, the time counts only when most of the road is known.
const KNOWN_ENOUGH_FOR_TIME = 0.6;

/** Is the traffic known on enough of this route to say how long it takes? */
export function knowsTravelTime(route) {
  return hasLiveTraffic(route) && (!route.ownTraffic || route.knownShare >= KNOWN_ENOUGH_FOR_TIME);
}

// Seconds left in current traffic, from the traveller's place on the line.
export function trafficSecondsLeft(route, segmentIndex = 0, position = null) {
  const seconds = route?.segmentSeconds;
  const coordinates = route?.geometry?.coordinates || [];
  if (!knowsTravelTime(route) || !seconds || seconds.length !== coordinates.length - 1) return null;
  const sum = seconds.reduce((total, value) => total + value, 0);
  if (!(sum > 0)) return null;
  const index = Math.max(0, Math.min(segmentIndex, seconds.length - 1));
  let left = seconds.slice(index + 1).reduce((total, value) => total + value, 0);
  const end = toPoint(coordinates[index + 1]);
  const length = areaLocationDistanceMeters(toPoint(coordinates[index]), end);
  const ahead = position && length > 0 ? Math.min(1, areaLocationDistanceMeters(position, end) / length) : 1;
  left += seconds[index] * ahead;
  // The route's total also counts turns and junctions; share them out.
  return left * Math.max(1, route.durationSeconds / sum);
}

// The time to show, or null to keep the "move to start" wording.
export function liveEtaSeconds({ trafficSeconds, measuredSeconds, started, topSpeedMps }) {
  if (trafficSeconds == null) return measuredSeconds;
  if (!started || topSpeedMps >= LIVE_ROUTE_SETTINGS.vehicleSpeedMps) return trafficSeconds;
  return measuredSeconds;
}

// "slow" when a real part of the trip is in heavy traffic, "normal" when it is
// not, null when the traffic is unknown on most of it.
export function trafficOnRoute(route) {
  const levels = route?.congestion;
  const seconds = route?.segmentSeconds;
  if (!hasLiveTraffic(route) || levels.length !== seconds?.length) return null;
  let total = 0;
  let known = 0;
  let slow = 0;
  levels.forEach((level, index) => {
    total += seconds[index];
    if (level !== "unknown") known += seconds[index];
    if (level === "heavy" || level === "severe") slow += seconds[index];
  });
  if (!(total > 0) || known / total < 0.5) return null;
  return slow / total >= 0.15 ? "slow" : "normal";
}
