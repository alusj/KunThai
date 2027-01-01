import assert from "node:assert/strict";
import test from "node:test";

import { createRoadSpeedCollector } from "./roadSpeedCollector.js";

const START = { lat: 8.48, lng: -13.23 };
const NORTH = 1 / 110574;
// Small steady errors, as a phone's position has.
const noise = (n) => Math.sin(n * 12.9898) * 3;

// Drives north: parts are [seconds, metres a second]. One position a second.
function drive(parts, { collector = createRoadSpeedCollector(), at = 0, meters = 0, every = 1, accuracy = 8 } = {}) {
  const readings = [];
  let second = 0;
  for (const [seconds, speed] of parts) {
    for (let n = 0; n < seconds; n += 1) {
      second += 1;
      meters += speed;
      if (second % every) continue;
      readings.push(...collector.feed({ lat: START.lat + (meters + noise(second)) * NORTH, lng: START.lng + noise(second + 50) * NORTH, accuracy, at: at + second * 1000 }));
    }
  }
  return { readings, collector, at: at + second * 1000, meters };
}
const speeds = ({ readings }) => readings.map((reading) => Math.round(reading.speed * 10) / 10);

test("a drive gives the real speed of each square, in the right direction", () => {
  const { readings } = drive([[120, 12]]);
  assert.ok(readings.length >= 6, String(readings.length));
  for (const reading of readings) {
    assert.ok(Math.abs(reading.speed - 12) < 1, String(reading.speed));
    assert.equal(reading.dir, 0);
    assert.deepEqual(Object.keys(reading).sort(), ["at", "dir", "speed", "x", "y"]);
  }
  // No square is told twice in one pass.
  assert.equal(new Set(readings.map(({ x, y }) => `${x},${y}`)).size, readings.length);
});

test("positions that come only every 12 seconds give the same answer", () => {
  const { readings } = drive([[180, 12]], { every: 12 });
  assert.ok(readings.length >= 8);
  for (const reading of readings) assert.ok(Math.abs(reading.speed - 12) < 1.5, String(reading.speed));
});

test("a traffic jam after a free road is measured, with its standing still", () => {
  // Free, then four squares of stop and go: 4 m/s for 8 s, still for 16 s.
  const jam = Array.from({ length: 22 }, () => [[8, 4], [16, 0]]).flat();
  const slow = speeds(drive([[90, 12], ...jam])).filter((speed) => speed < 3);
  assert.ok(slow.length >= 3, String(slow));
  for (const speed of slow) assert.ok(speed > 0.9 && speed < 1.9, String(speed));
});

test("walking, parking, a short stop and poor GPS say nothing about the road", () => {
  assert.deepEqual(speeds(drive([[900, 1.4]])), [], "walking from the start");
  assert.deepEqual(speeds(drive([[900, 3.8]])), [], "running or a slow bicycle");

  const afterRide = drive([[90, 12], [5, 0], [900, 1.4]]);
  assert.ok(speeds(afterRide).filter((speed) => speed < 3).length <= 1, "got out and walked on");

  const stops = speeds(drive([[90, 12], [70, 0], [90, 12]]));
  assert.ok(stops.length >= 10 && stops.every((speed) => speed > 8), `one stop for a passenger: ${stops}`);
  const parked = speeds(drive([[90, 12], [900, 0], [90, 12]]));
  assert.ok(parked.length >= 9 && parked.every((speed) => speed > 8), `parked: ${parked}`);
  const waiting = speeds(drive([[200, 0], [90, 12]]));
  assert.ok(waiting.every((speed) => speed > 8), `waited before the ride: ${waiting}`);

  assert.deepEqual(speeds(drive([[120, 12]], { accuracy: 60 })), []);
  assert.deepEqual(speeds(drive([[120, 90]])), [], "a plane");
});

test("a silence with a jump starts again instead of guessing the way between", () => {
  const first = drive([[60, 12]]);
  const later = drive([[60, 12]], { collector: first.collector, at: first.at + 60_000, meters: first.meters + 2500 });
  for (const speed of speeds(later)) assert.ok(Math.abs(speed - 12) < 1, String(speed));
  // The end of a ride hands over what was still waiting, once.
  assert.equal(later.collector.stop().length, 1);
  assert.deepEqual(later.collector.stop(), []);
});
