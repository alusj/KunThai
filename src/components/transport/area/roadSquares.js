// The map squares KunThai's own traffic is kept in: the map's tiles at zoom 18
// (about 150 m wide at the equator, less towards the poles), each with 16
// directions of travel. The same sums are in migration 20270119093700.

import { areaLocationDistanceMeters } from "./areaLocationTracking.js";

const ACROSS = 2 ** 18;
const radians = (degrees) => (degrees * Math.PI) / 180;
const within = (value) => Math.max(0, Math.min(ACROSS - 1, Math.floor(value)));

export function roadSquare({ lat, lng }) {
  const angle = radians(Math.max(-85, Math.min(85, lat)));
  return {
    x: within((((((lng + 180) % 360) + 360) % 360) / 360) * ACROSS),
    y: within(((1 - Math.log(Math.tan(angle) + 1 / Math.cos(angle)) / Math.PI) / 2) * ACROSS),
  };
}

export function squareMeters(lat) {
  return 152.87 * Math.cos(radians(lat));
}

/** Degrees from north, 0 to 360, from one place to the next. */
export function travelBearing(from, to) {
  const across = (((to.lng - from.lng + 540) % 360) - 180) * Math.cos(radians((from.lat + to.lat) / 2));
  return ((Math.atan2(across, to.lat - from.lat) * 180) / Math.PI + 360) % 360;
}

export const DIRECTION_DEGREES = 22.5;

export function travelDirection(bearing) {
  return Math.round((((bearing % 360) + 360) % 360) / DIRECTION_DEGREES) % 16;
}

/** How far apart two directions are, 0 to 180 degrees. */
export function turnBetween(a, b) {
  return Math.abs((((a - b) % 360) + 540) % 360 - 180);
}

// A road cut into short steps, so each can be looked up in its square:
// { segment, from, to (fractions of that stretch), lat, lng, bearing, meters, start }.
const STEP_METERS = 40;

export function roadSteps(coordinates = [], { fromMeters = 0, maxMeters = Infinity } = {}) {
  const steps = [];
  let along = 0;
  for (let segment = 0; segment < coordinates.length - 1; segment += 1) {
    const [a, b] = [coordinates[segment], coordinates[segment + 1]].map(([lng, lat]) => ({ lat, lng }));
    const length = areaLocationDistanceMeters(a, b);
    if (along > fromMeters + maxMeters) break;
    if (along + length >= fromMeters && length > 0) {
      const count = Math.max(1, Math.ceil(length / STEP_METERS));
      const bearing = travelBearing(a, b);
      const across = ((b.lng - a.lng + 540) % 360) - 180;
      // Only the steps inside the asked part, also on one very long straight.
      const first = Math.max(0, Math.floor(((fromMeters - along) / length) * count));
      const last = Math.min(count, Math.ceil(((fromMeters + maxMeters - along) / length) * count));
      for (let step = first; step < last; step += 1) {
        const middle = (step + 0.5) / count;
        steps.push({
          segment,
          from: step / count,
          to: (step + 1) / count,
          lat: a.lat + (b.lat - a.lat) * middle,
          lng: a.lng + across * middle,
          bearing,
          meters: length / count,
          start: along + (length * step) / count,
        });
      }
    }
    along += length;
  }
  return steps;
}

// The square a step lies in, then the ones just beside the road: a phone's
// position is a few metres off, so a road near an edge is measured in both.
const BESIDE_METERS = 20;

export function squaresOfStep(step) {
  const side = radians(step.bearing + 90);
  const north = (Math.cos(side) * BESIDE_METERS) / 110540;
  const east = (Math.sin(side) * BESIDE_METERS) / (111320 * Math.max(0.05, Math.cos(radians(step.lat))));
  const found = [];
  for (const way of [0, 1, -1]) {
    const square = roadSquare({ lat: step.lat + north * way, lng: step.lng + east * way });
    if (!found.some((other) => other.x === square.x && other.y === square.y)) found.push(square);
  }
  return found;
}
