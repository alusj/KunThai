// How fast the road is moving, measured by one phone: each map square it
// crosses in a vehicle gives { x, y, dir, speed, at }, and nothing else. The
// phone works this out itself; its positions are never sent.
//
// What must not be taken for traffic: someone walking or cycling slowly, a
// parked vehicle, a stop for a passenger or a red light, and poor GPS.

import { areaLocationDistanceMeters } from "./areaLocationTracking.js";
import { roadSquare, squareMeters, travelBearing, travelDirection } from "./roadSquares.js";

export const ROAD_SPEED = {
  maxAccuracyMeters: 35,
  // Smaller moves than this are GPS noise around a vehicle that stands still.
  minMoveMeters: 8,
  // No position for this long: where the phone went is not known.
  maxSilenceMs: 180_000,
  // A shorter silence is fine unless the phone is far away after it.
  shortSilenceMs: 20_000,
  farMeters: 200,
  maxMps: 45,
  // Less of a square than this says nothing about its road.
  minCrossMeters: 60,
  // Longer than this in one square is parked.
  maxSquareMs: 240_000,
  // A whole square faster than this (20 km/h) is a vehicle; the next minutes
  // count as the same ride, also when it slows to a crawl.
  vehicleMps: 5.5,
  vehicleMs: 15 * 60_000,
  // Steady walking pace for this long: they got out.
  walkMps: [0.6, 2.4],
  notWalkMps: 3.2,
  walkMs: 120_000,
  // One slow square between two much faster ones is a stop, not traffic.
  slowMps: 3,
  stopRatio: 2.5,
};

const pointOf = ({ lat, lng }) => ({ lat, lng });

/** feed({ lat, lng, accuracy, at }) answers the squares finished since. */
export function createRoadSpeedCollector() {
  // The last place that counts as a move, and when the last position came.
  let anchor = null;
  let heardAt = 0;
  let square = null;
  // The newest square waits for the one after it, to see whether it was a stop.
  let held = null;
  let vehicleUntil = 0;
  let walkedMs = 0;

  function release(next) {
    const ready = held;
    held = next ? { ...next, before: ready?.speed || 0 } : null;
    if (!ready) return [];
    const wasFaster = ready.before >= Math.max(ready.speed * ROAD_SPEED.stopRatio, ROAD_SPEED.vehicleMps - 0.5);
    const isFaster = !next || next.speed >= Math.max(ready.speed * ROAD_SPEED.stopRatio, ROAD_SPEED.vehicleMps - 0.5);
    if (ready.speed < ROAD_SPEED.slowMps && wasFaster && isFaster) return [];
    const { before: _before, ...reading } = ready;
    return [reading];
  }

  function finishSquare(exit, at) {
    const meters = areaLocationDistanceMeters(square.entry, exit);
    const ms = at - square.at;
    const enough = Math.min(ROAD_SPEED.minCrossMeters, squareMeters(exit.lat) * 0.5);
    if (meters < enough || ms <= 0 || ms > ROAD_SPEED.maxSquareMs) return release(null);
    const speed = meters / (ms / 1000);
    if (speed > ROAD_SPEED.maxMps) return release(null);
    if (speed >= ROAD_SPEED.vehicleMps) vehicleUntil = at + ROAD_SPEED.vehicleMs;
    // The first square is where the ride began, so part of its time was parked.
    if (square.first || at > vehicleUntil) return release(null);
    return release({ x: square.x, y: square.y, dir: travelDirection(travelBearing(square.entry, exit)), speed, at });
  }

  function restart(fix) {
    const done = release(null);
    anchor = fix ? { ...pointOf(fix), at: fix.at } : null;
    square = fix ? { ...roadSquare(fix), entry: pointOf(fix), at: fix.at, first: true } : null;
    walkedMs = 0;
    return done;
  }

  return {
    feed(fix) {
      const at = Number(fix?.at);
      if (!Number.isFinite(fix?.lat) || !Number.isFinite(fix?.lng) || !Number.isFinite(at)) return [];
      if (!(fix.accuracy >= 0) || fix.accuracy > ROAD_SPEED.maxAccuracyMeters) return [];
      if (!anchor) {
        heardAt = at;
        return restart({ ...pointOf(fix), at });
      }
      if (at <= heardAt) return [];
      const silence = at - heardAt;
      heardAt = at;
      const meters = areaLocationDistanceMeters(anchor, fix);
      const ms = at - anchor.at;
      if (
        silence > ROAD_SPEED.maxSilenceMs || (silence > ROAD_SPEED.shortSilenceMs && meters > ROAD_SPEED.farMeters)
        || meters / (ms / 1000) > ROAD_SPEED.maxMps
      ) return restart({ ...pointOf(fix), at });
      if (meters < ROAD_SPEED.minMoveMeters) return [];

      const pace = meters / (ms / 1000);
      if (pace >= ROAD_SPEED.walkMps[0] && pace <= ROAD_SPEED.walkMps[1]) walkedMs += ms;
      else if (pace > ROAD_SPEED.notWalkMps) walkedMs = 0;
      if (walkedMs >= ROAD_SPEED.walkMs) {
        vehicleUntil = 0;
        held = null;
      }

      // Walk the move in short steps, so time lands in the square it was spent in.
      const done = [];
      const count = Math.max(1, Math.ceil(meters / 15));
      const across = ((fix.lng - anchor.lng + 540) % 360) - 180;
      for (let step = 1; step <= count; step += 1) {
        const share = step / count;
        const point = { lat: anchor.lat + (fix.lat - anchor.lat) * share, lng: anchor.lng + across * share };
        const next = roadSquare(point);
        if (next.x === square.x && next.y === square.y) continue;
        const crossedAt = anchor.at + ms * share;
        done.push(...finishSquare(point, crossedAt));
        square = { ...next, entry: point, at: crossedAt, first: false };
      }
      anchor = { ...pointOf(fix), at };
      return done;
    },
    /** The ride is over, or the phone stopped looking. */
    stop() {
      return restart(null);
    },
  };
}
