// The route line drawing itself out after Route there (routeReveal.js): where
// along the route the line has reached at each moment. Coordinates are
// [lng, lat] pairs, as in the route's GeoJSON.

const EARTH_METERS = 6371000;

function toRad(value) {
  return (value * Math.PI) / 180;
}

export function metersBetween(a, b) {
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Distance from the start of the route to each of its points. */
export function cumulativeMeters(coordinates = []) {
  const out = [];
  let total = 0;
  coordinates.forEach((point, index) => {
    if (index) total += metersBetween(coordinates[index - 1], point);
    out.push(total);
  });
  return out;
}

/** The route from its start up to `meters` along it, ending exactly there. */
export function lineUpTo(coordinates, cumulative, meters) {
  if (coordinates.length < 2) return coordinates.slice();
  const total = cumulative[cumulative.length - 1];
  if (meters >= total) return coordinates.slice();
  if (meters <= 0) return [coordinates[0], coordinates[0]];
  let index = 1;
  while (index < cumulative.length && cumulative[index] < meters) index += 1;
  const from = coordinates[index - 1];
  const to = coordinates[index];
  const span = cumulative[index] - cumulative[index - 1];
  const amount = span > 0 ? (meters - cumulative[index - 1]) / span : 1;
  const tip = [from[0] + (to[0] - from[0]) * amount, from[1] + (to[1] - from[1]) * amount];
  return [...coordinates.slice(0, index), tip];
}

/** How far along the route it passes closest to `point` ({ lat, lng }). */
export function metersAlongTo(coordinates, cumulative, point) {
  if (!point || !coordinates.length) return 0;
  const target = [Number(point.lng), Number(point.lat)];
  let best = 0;
  let bestDistance = Infinity;
  coordinates.forEach((coordinate, index) => {
    const distance = metersBetween(coordinate, target);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = cumulative[index];
    }
  });
  return best;
}

/** Slow away, quick through the middle, slow into the arrival. */
export function easeInOut(t) {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

/** About two seconds however long the trip; a little longer with a pickup. */
export function revealDurationMs({ withPickup = false } = {}) {
  return withPickup ? 2600 : 1800;
}
