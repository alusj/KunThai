// "Find another route": telling roads apart and choosing which one to offer.
// Pure geometry, used by routeService.js. Lines are GeoJSON [lng, lat] lists.

const EARTH_M_PER_DEGREE = 111195;
// Two lines closer than this follow the same road (services draw the same
// road a few metres apart).
const SAME_ROAD_M = 30;
// Above this share of common road it is not another route.
const DIFFERENT_ENOUGH = 0.6;
// Accepted only when nothing better exists: the difference must still be seen.
const LEAST_DIFFERENT = 0.7;
// From here on two lines are the same route.
const SAME_ROUTE = 0.85;

const radians = (degrees) => (degrees * Math.PI) / 180;

function metersBetween(a, b) {
  const x = (b[0] - a[0]) * Math.cos(radians((a[1] + b[1]) / 2));
  const y = b[1] - a[1];
  return Math.hypot(x, y) * EARTH_M_PER_DEGREE;
}

export function lineLength(line = []) {
  let total = 0;
  for (let index = 1; index < line.length; index += 1) total += metersBetween(line[index - 1], line[index]);
  return total;
}

function between(a, b, share) {
  return [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];
}

// Points every `step` metres along the line, both ends included.
function samplePoints(line, step) {
  if (line.length < 2) return [...line];
  const points = [line[0]];
  let next = step;
  let walked = 0;
  for (let index = 1; index < line.length; index += 1) {
    const length = metersBetween(line[index - 1], line[index]);
    while (next <= walked + length && length > 0) {
      points.push(between(line[index - 1], line[index], (next - walked) / length));
      next += step;
    }
    walked += length;
  }
  points.push(line[line.length - 1]);
  return points;
}

export function pointAlong(line, share) {
  const target = lineLength(line) * share;
  let walked = 0;
  for (let index = 1; index < line.length; index += 1) {
    const length = metersBetween(line[index - 1], line[index]);
    if (walked + length >= target && length > 0) return between(line[index - 1], line[index], (target - walked) / length);
    walked += length;
  }
  return line[line.length - 1];
}

// The part of the line still ahead of the traveller.
export function lineAhead(line = [], position) {
  if (!position || line.length < 2) return line;
  const here = [Number(position.lng), Number(position.lat)];
  const scale = Math.cos(radians(here[1]));
  let best = { distance: Infinity, index: 1, point: line[0] };
  for (let index = 1; index < line.length; index += 1) {
    const [a, b] = [line[index - 1], line[index]];
    const [ax, ay] = [(a[0] - here[0]) * scale, a[1] - here[1]];
    const [dx, dy] = [(b[0] - a[0]) * scale, b[1] - a[1]];
    const size = dx * dx + dy * dy;
    const share = size ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / size)) : 0;
    const distance = Math.hypot(ax + share * dx, ay + share * dy);
    if (distance < best.distance) best = { distance, index, point: between(a, b, share) };
  }
  return [best.point, ...line.slice(best.index)];
}

// Splits the line at `meters` from its start.
export function splitLine(line, meters) {
  let walked = 0;
  for (let index = 1; index < line.length; index += 1) {
    const length = metersBetween(line[index - 1], line[index]);
    if (walked + length >= meters && length > 0) {
      const cut = between(line[index - 1], line[index], (meters - walked) / length);
      return [[...line.slice(0, index), cut], [cut, ...line.slice(index)]];
    }
    walked += length;
  }
  return [line, []];
}

// How much of `line` runs on the roads of `others`, 0 to 1. The other lines
// go into a grid of road-wide squares, so city-to-city lines stay quick.
export function sharedRoad(line = [], others = []) {
  const known = others.filter((other) => other?.length >= 2);
  if (!known.length || line.length < 2) return 0;
  const scale = Math.cos(radians(line[0][1]));
  const cell = (value) => Math.floor((value * EARTH_M_PER_DEGREE) / SAME_ROAD_M);
  const roads = new Set();
  for (const other of known) {
    for (const [lng, lat] of samplePoints(other, SAME_ROAD_M / 2)) roads.add(`${cell(lng * scale)}:${cell(lat)}`);
  }
  const points = samplePoints(line, Math.max(SAME_ROAD_M, lineLength(line) / 400));
  const onRoad = points.filter(([lng, lat]) => {
    const [x, y] = [cell(lng * scale), cell(lat)];
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) if (roads.has(`${x + dx}:${y + dy}`)) return true;
    }
    return false;
  });
  return onRoad.length / points.length;
}

// Places to close off so the route service has to find another way: the
// reported problem (if any) plus points on the roads already offered. Round 0
// closes the middle of each road, round 1 a third and two thirds of the way.
export function spotsToAvoid(lines = [], { round = 0, issues = [] } = {}) {
  const ends = lines.flatMap((line) => [line[0], line[line.length - 1]]);
  const spots = issues
    .map((issue) => ({ lat: Number(issue?.lat), lng: Number(issue?.lng), radiusMeters: 150 }))
    .filter((spot) => Number.isFinite(spot.lat) && Number.isFinite(spot.lng)
      && ends.every((end) => metersBetween(end, [spot.lng, spot.lat]) > spot.radiusMeters * 2))
    .slice(0, 2);
  for (const line of lines.slice(0, 3)) {
    const length = lineLength(line);
    const radiusMeters = Math.round(Math.min(400, Math.max(40, length * 0.04)));
    for (const share of round ? [1 / 3, 2 / 3] : [1 / 2]) {
      // Never close the road right at the traveller or the destination.
      if (length * Math.min(share, 1 - share) < radiusMeters * 2) continue;
      const [lng, lat] = pointAlong(line, share);
      spots.push({ lat, lng, radiusMeters });
    }
  }
  return spots.slice(0, 6);
}

// Route services count time differently (one may call the same road 18 minutes
// and another 24), so a candidate is first put on the current route's clock.
function fairDuration(candidate, pool, current) {
  const own = pool.filter((route) => route.engine === candidate.engine);
  const sameRoad = own.find((route) => sharedRoad(route.line, [current.line]) > SAME_ROUTE
    && sharedRoad(current.line, [route.line]) > SAME_ROUTE);
  const reference = sameRoad || own.find((route) => route.main) || null;
  if (!reference?.durationSeconds || !current.durationSeconds) return candidate.durationSeconds;
  const factor = sameRoad
    ? current.durationSeconds / sameRoad.durationSeconds
    : (current.durationSeconds / current.distanceMeters) / (reference.durationSeconds / reference.distanceMeters);
  return Number.isFinite(factor) && factor > 0 ? candidate.durationSeconds * factor : candidate.durationSeconds;
}

// The best route in `pool` that really is another road than `known`, or null.
// Away from the reported problem first, then the quickest.
export function chooseAnotherRoute(pool = [], { current, known = [], hasIssue = () => false, lastChance = false } = {}) {
  const limit = lastChance ? LEAST_DIFFERENT : DIFFERENT_ENOUGH;
  const options = pool
    .filter((route) => route.line?.length >= 2)
    .map((route) => {
      const durationSeconds = fairDuration(route, pool, current);
      return { ...route, durationSeconds, extraSeconds: durationSeconds - current.durationSeconds };
    })
    // A detour nobody would take is not a suggestion.
    .filter((route) => route.extraSeconds <= Math.max(600, current.durationSeconds * 2)
      && route.distanceMeters <= Math.max(current.distanceMeters + 5000, current.distanceMeters * 3))
    .filter((route) => known.every((line) => sharedRoad(route.line, [line]) <= limit))
    .map((route) => ({ ...route, passesIssue: Boolean(hasIssue(route.line)) }))
    .filter((route) => lastChance || !route.passesIssue)
    .sort((a, b) => Number(a.passesIssue) - Number(b.passesIssue) || a.durationSeconds - b.durationSeconds);
  return options[0] || null;
}
