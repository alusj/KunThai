import assert from "node:assert/strict";
import test from "node:test";

import { describeTraffic } from "./liveRouteMessages.js";
import { hasLiveTraffic, isLiveRoute, trafficSecondsLeft } from "./liveRouteUpdates.js";
import { roadSquare, roadSteps } from "./roadSquares.js";
import { trafficFeatures, trafficRuns } from "./trafficFlightPlan.js";
import { sameOwnTraffic, segmentAtSamePlace, squaresOnRoute, withOwnTraffic, withoutOwnTraffic } from "./ownTraffic.js";

// 4.4 km north in one straight line: a road with no points between its ends.
const ROUTE = { geometry: { type: "LineString", coordinates: [[-13.23, 8.44], [-13.23, 8.48]] }, distanceMeters: 4423, durationSeconds: 400 };
const squares = [...new Map(roadSteps(ROUTE.geometry.coordinates).map((step) => {
  const square = roadSquare(step);
  return [`${square.x},${square.y}`, square];
})).values()];
const speeds = (from, to, level, kmh, { dir = 0, few = 0 } = {}) => squares.slice(from, to).map(({ x, y }) => [x, y, dir, level, kmh, few]);
const levels = (route) => trafficRuns(route).map((run) => run.level);

test("asks for the squares under the road and just beside it, and nothing about the trip", () => {
  const asked = squaresOnRoute(ROUTE);
  assert.equal(asked.length % 2, 0);
  assert.ok(asked.every(Number.isInteger));
  const keys = new Set(Array.from({ length: asked.length / 2 }, (_, n) => `${asked[n * 2]},${asked[n * 2 + 1]}`));
  for (const { x, y } of squares) assert.ok(keys.has(`${x},${y}`));
  // A very long road stays one small question.
  const long = { geometry: { coordinates: [[0, 40], [0, 45]] } };
  assert.ok(squaresOnRoute(long).length <= 2400);
  assert.notDeepEqual(squaresOnRoute(long), squaresOnRoute(long, { fromMeters: 100_000 }));
});

test("the phones' speeds become the same levels, time and words as a live route", () => {
  const route = withOwnTraffic(ROUTE, { speeds: [...speeds(0, 12, 1, 40), ...speeds(12, 18, 3, 5), ...speeds(18, 40, 1, 40)], reports: [] });
  assert.equal(route.ownTraffic, true);
  assert.equal(hasLiveTraffic(route), true);
  assert.equal(isLiveRoute(route), false, "never taken for a route of the live service");
  assert.deepEqual(levels(route), ["clear", "heavy", "clear"]);
  const { coordinates } = route.geometry;
  assert.equal(route.congestion.length, coordinates.length - 1);
  assert.equal(route.segmentSeconds.length, coordinates.length - 1);
  assert.ok(coordinates.length <= 6, "a new point only where the traffic changes");
  assert.deepEqual([coordinates[0], coordinates[coordinates.length - 1]], ROUTE.geometry.coordinates);

  // About 900 m at 5 km/h instead of 40 km/h: some nine minutes more.
  const traffic = describeTraffic(route);
  assert.equal(traffic.kind, "heavy");
  assert.ok(traffic.addsMinutes >= 7 && traffic.addsMinutes <= 11, String(traffic.addsMinutes));
  assert.ok(Math.abs(traffic.aheadMeters - 1800) < 160, String(traffic.aheadMeters));
  assert.ok(Math.abs(route.durationSeconds - ROUTE.durationSeconds - traffic.addsMinutes * 60) < 60);
  assert.equal(Math.round(trafficSecondsLeft(route, 0, { lat: 8.44, lng: -13.23 })), Math.round(route.durationSeconds));
  assert.ok(trafficFeatures(route).features.every((feature) => feature.geometry.coordinates.length >= 2));

  // And back to the road as it was.
  assert.deepEqual(withoutOwnTraffic(route), ROUTE);
  assert.equal(withoutOwnTraffic(ROUTE), ROUTE);
});

test("the other side of the road, a crossing road and too little are not shown", () => {
  for (const dir of [8, 4, 12, 2]) assert.equal(withOwnTraffic(ROUTE, { speeds: speeds(0, 40, 3, 5, { dir }) }), ROUTE, `direction ${dir}`);
  for (const dir of [1, 15]) assert.deepEqual(levels(withOwnTraffic(ROUTE, { speeds: speeds(0, 40, 3, 5, { dir }) })), ["heavy"], `direction ${dir}`);
  assert.equal(withOwnTraffic(ROUTE, { speeds: speeds(3, 5, 1, 40) }), ROUTE);
  assert.equal(withOwnTraffic(ROUTE, null), ROUTE);
  const mapbox = { ...ROUTE, provider: "mapbox" };
  assert.equal(withOwnTraffic(mapbox, { speeds: speeds(0, 40, 3, 5) }), mapbox, "the live service's road keeps its own");
  assert.equal(withOwnTraffic({ ...ROUTE, approximate: true }, { speeds: speeds(0, 40, 3, 5) }).ownTraffic, undefined, "not on a straight line");
});

test("one phone alone: a short slow stretch is a stop, a long one is traffic", () => {
  const clear = speeds(0, 40, 1, 40);
  const lone = (from, to) => withOwnTraffic(ROUTE, { speeds: [...clear.slice(0, from), ...speeds(from, to, 3, 5, { few: 1 }), ...clear.slice(to)] });
  assert.ok(!levels(lone(10, 11)).includes("heavy"));
  assert.ok(levels(lone(10, 13)).includes("heavy"));
});

test("reports colour the road around them; confirmed ones count for more", () => {
  const at = { lat: 8.46, lng: -13.2301 };
  const show = (report, base = []) => withOwnTraffic(ROUTE, { speeds: base, reports: [{ kind: "traffic", heading: 0, confirmed: false, ...at, ...report }] });
  assert.deepEqual(levels(show({})), ["unknown", "slow", "unknown"]);
  assert.deepEqual(levels(show({ confirmed: true })), ["unknown", "heavy", "unknown"]);
  const run = trafficRuns(show({ confirmed: true }))[1];
  assert.ok(Math.abs(run.toMeters - run.fromMeters - 300) < 60, String(run.toMeters - run.fromMeters));
  assert.equal(show({ heading: 180 }), ROUTE, "traffic on the other side");
  assert.deepEqual(levels(show({ kind: "closed", heading: 180, confirmed: true })), ["unknown", "heavy", "unknown"], "closed is closed both ways");
  assert.equal(show({ lng: -13.235 }), ROUTE, "another road");
  assert.deepEqual(levels(show({}, speeds(0, 40, 1, 40))), ["clear"], "phones moving freely know better than one report");
  assert.deepEqual(levels(show({ confirmed: true }, speeds(0, 40, 1, 40))), ["clear", "heavy", "clear"]);
  // A report gives no speed, so no minutes are made up.
  assert.equal(Math.round(show({ confirmed: true }).durationSeconds), ROUTE.durationSeconds);
});

test("an accident is not called slow traffic, and does not hide the jam behind it", () => {
  const at = roadSteps(ROUTE.geometry.coordinates).find((step) => step.start >= 800);
  const reports = [{ kind: "accident", lat: at.lat, lng: at.lng, heading: null, confirmed: true }];
  const clear = withOwnTraffic(ROUTE, { speeds: speeds(0, squares.length, 1, 40), reports });
  assert.ok(levels(clear).includes("heavy"), "the road is red there");
  assert.equal(describeTraffic(clear).kind, "partly");
  const jam = withOwnTraffic(ROUTE, { speeds: [...speeds(0, 14, 1, 40), ...speeds(14, 20, 3, 5), ...speeds(20, squares.length, 1, 40)], reports });
  const said = describeTraffic(jam);
  assert.equal(said.kind, "heavy");
  assert.ok(said.aheadMeters > 1500 && said.addsMinutes >= 3, JSON.stringify(said));
  assert.equal(withoutOwnTraffic(jam).reportedParts, undefined);
  const traffic = withOwnTraffic(ROUTE, { speeds: [], reports: [{ ...reports[0], kind: "traffic" }] });
  assert.equal(describeTraffic(traffic).kind, "heavy", "reported traffic is traffic");
});

test("the traveller's place on the line stays the same when it gets new points", () => {
  const before = [[0, 0], [0, 0.01], [0, 0.02], [0, 0.03]];
  const after = [[0, 0], [0, 0.005], [0, 0.01], [0, 0.015], [0, 0.02], [0, 0.03]];
  assert.deepEqual([0, 1, 2].map((index) => segmentAtSamePlace(before, index, after)), [0, 2, 4]);
  assert.deepEqual([0, 2, 4].map((index) => segmentAtSamePlace(after, index, before)), [0, 1, 2]);
  assert.equal(segmentAtSamePlace(before, 9, after), 4);
});

test("knows when nothing changed", () => {
  const before = withOwnTraffic(ROUTE, { speeds: speeds(0, 40, 1, 40) });
  assert.equal(sameOwnTraffic(before, withOwnTraffic(before, { speeds: speeds(0, 40, 1, 45) })), true);
  assert.equal(sameOwnTraffic(before, withOwnTraffic(before, { speeds: speeds(0, 40, 2, 15) })), false);
  assert.equal(sameOwnTraffic(before, ROUTE), false);
  assert.equal(sameOwnTraffic(ROUTE, ROUTE), true);
});
