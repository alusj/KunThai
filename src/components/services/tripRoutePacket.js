// A trip's route as it travels from the driver's phone to the passenger's
// (tripRouteShare.js): small enough for one live message, and nothing in it
// that is not about this trip.

const LEVELS = ["unknown", "low", "moderate", "heavy", "severe"];
const MAX_POINTS = 3000;
const SCALE = 1e5; // about a metre

const whole = (value) => Math.round(Number(value) || 0);
const point = (value) => (Number.isFinite(Number(value?.lat)) && Number.isFinite(Number(value?.lng)) && value?.lat !== null
  ? { lat: Number(value.lat), lng: Number(value.lng) }
  : null);

/** `stops`: { pickup, dropoff }; pickup is null once it is behind the driver. */
export function packTripRoute(route, { pickup = null, dropoff = null } = {}) {
  const coordinates = route?.geometry?.coordinates || [];
  if (coordinates.length < 2) return null;
  const levels = route.congestion?.length === coordinates.length - 1 ? route.congestion : null;
  const step = Math.ceil(coordinates.length / MAX_POINTS);

  // Points as steps from the one before; levels as [level, how many].
  const line = [];
  const traffic = [];
  let before = [0, 0];
  for (let index = 0; index < coordinates.length; index += step) {
    const last = index + step >= coordinates.length;
    const source = coordinates[last ? coordinates.length - 1 : index];
    const next = [whole(source[0] * SCALE), whole(source[1] * SCALE)];
    line.push(next[0] - before[0], next[1] - before[1]);
    before = next;
    if (levels && !last) {
      // The worst of the stretches joined into one, so no jam is lost.
      const level = Math.max(...levels.slice(index, index + step).map((name) => Math.max(0, LEVELS.indexOf(name))));
      if (traffic.length && traffic[traffic.length - 1][0] === level) traffic[traffic.length - 1][1] += 1;
      else traffic.push([level, 1]);
    }
  }

  return {
    v: 1,
    line,
    ...(levels ? { traffic } : {}),
    meters: whole(route.distanceMeters),
    seconds: whole(route.durationSeconds),
    ...(route.provider === "mapbox" ? { mapbox: true } : {}),
    ...(route.ownTraffic ? { own: true } : {}),
    pickup: point(pickup),
    dropoff: point(dropoff),
  };
}

/** { route, pickup, dropoff } as the map draws it, or null if unreadable. */
export function unpackTripRoute(packet) {
  const { line, traffic } = packet || {};
  if (packet?.v !== 1 || !Array.isArray(line) || line.length < 4 || line.length % 2 || line.length > (MAX_POINTS + 1) * 2) return null;
  const coordinates = [];
  let [lng, lat] = [0, 0];
  for (let index = 0; index < line.length; index += 2) {
    lng += Number(line[index]);
    lat += Number(line[index + 1]);
    if (!(Math.abs(lng) <= 180 * SCALE) || !(Math.abs(lat) <= 90 * SCALE)) return null;
    coordinates.push([lng / SCALE, lat / SCALE]);
  }
  const congestion = [];
  for (const [level, count] of Array.isArray(traffic) ? traffic : []) {
    for (let index = 0; index < count && congestion.length < coordinates.length; index += 1) congestion.push(LEVELS[level] || "unknown");
  }
  return {
    route: {
      geometry: { type: "LineString", coordinates },
      distanceMeters: whole(packet.meters),
      durationSeconds: whole(packet.seconds),
      ...(packet.mapbox === true ? { provider: "mapbox" } : {}),
      ...(packet.own === true ? { ownTraffic: true } : {}),
      ...(congestion.length === coordinates.length - 1 ? { congestion } : {}),
    },
    pickup: point(packet.pickup),
    dropoff: point(packet.dropoff),
  };
}

/**
 * What is left to the passenger's next stop: { stop, meters, seconds }.
 * `legs` are the route's parts, to the pickup and from there on.
 */
export function leftToNextStop({ meters, seconds, legs = [], pickupAhead = false }) {
  if (!Number.isFinite(meters)) return null;
  const known = Number.isFinite(seconds) ? seconds : null;
  if (!pickupAhead || legs.length < 2) return { stop: "dropoff", meters: whole(meters), seconds: known === null ? null : whole(known) };
  const [first, second] = legs;
  const toPickup = Math.max(0, meters - second.distanceMeters);
  const planned = first.distanceMeters > 0 ? first.durationSeconds * Math.min(1, toPickup / first.distanceMeters) : 0;
  const share = planned + second.durationSeconds > 0 ? planned / (planned + second.durationSeconds) : 0;
  return { stop: "pickup", meters: whole(toPickup), seconds: known === null ? null : whole(known * share) };
}
