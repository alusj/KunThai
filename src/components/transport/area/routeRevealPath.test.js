import test from "node:test";
import assert from "node:assert/strict";
import { cumulativeMeters, easeInOut, lineUpTo, metersAlongTo, metersBetween, revealDurationMs } from "./routeRevealPath.js";

// Three points due east along the equator, about 1.1 km apart.
const route = [[0, 0], [0.01, 0], [0.02, 0]];
const along = cumulativeMeters(route);

test("distances add up along the route", () => {
  assert.equal(along[0], 0);
  assert.ok(Math.abs(along[1] - 1112) < 2);
  assert.ok(Math.abs(along[2] - 2 * along[1]) < 0.01);
  assert.ok(Math.abs(metersBetween(route[0], route[2]) - along[2]) < 0.01);
});

test("the drawn line ends exactly where the reveal has reached", () => {
  const half = lineUpTo(route, along, along[1] / 2);
  assert.equal(half.length, 2);
  assert.ok(Math.abs(half[1][0] - 0.005) < 1e-9);
  const past = lineUpTo(route, along, along[1] * 1.5);
  assert.equal(past.length, 3);
  assert.deepEqual(past[1], [0.01, 0]);
  assert.ok(Math.abs(past[2][0] - 0.015) < 1e-9);
});

test("before it starts the line is a dot at the start; at the end it is the whole route", () => {
  assert.deepEqual(lineUpTo(route, along, 0), [[0, 0], [0, 0]]);
  assert.deepEqual(lineUpTo(route, along, along[2] + 50), route);
});

test("the pickup is found where the route passes it", () => {
  const meters = metersAlongTo(route, along, { lng: 0.0101, lat: 0.0001 });
  assert.equal(meters, along[1]);
});

test("the pace eases away and into the arrival", () => {
  assert.equal(easeInOut(0), 0);
  assert.equal(easeInOut(1), 1);
  assert.equal(easeInOut(0.5), 0.5);
  assert.ok(easeInOut(0.1) < 0.1);
  assert.ok(easeInOut(0.9) > 0.9);
});

test("a trip with a pickup takes a little longer to draw", () => {
  assert.ok(revealDurationMs({ withPickup: true }) > revealDurationMs());
  assert.ok(revealDurationMs() <= 2000);
});
