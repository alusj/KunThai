import assert from "node:assert/strict";
import test from "node:test";

import { describeTraffic, trafficNews } from "./liveRouteMessages.js";
import { FLIGHT, TRAFFIC_COLORS, flightCamera, flightPace, nearZoomFor, pointOnLine, trafficFeatures, trafficGradient, trafficRuns } from "./trafficFlightPlan.js";

// A straight road north in steps of about 111 m, one level for each step.
function road(levels, { lat = 8.4, lng = -13.2, secondsFor = { low: 8, moderate: 20, heavy: 60, severe: 90, unknown: 8 } } = {}) {
  return {
    provider: "mapbox",
    geometry: { type: "LineString", coordinates: [...levels, ""].map((_, index) => [lng, lat + index * 0.001]) },
    congestion: levels,
    segmentSeconds: levels.map((level) => secondsFor[level]),
    durationSeconds: 100,
  };
}
const many = (count, level) => Array(count).fill(level);
const mixed = road([...many(40, "low"), ...many(10, "moderate"), ...many(10, "heavy"), ...many(2, "severe"), ...many(38, "low")]);

test("the road is cut where the traffic changes", () => {
  const runs = trafficRuns(mixed);
  assert.deepEqual(runs.map((run) => run.level), ["clear", "slow", "heavy", "clear"]);
  assert.ok(Math.abs(runs[1].from - 0.4) < 0.01 && Math.abs(runs[2].to - 0.62) < 0.01);
  assert.equal(runs[0].from, 0);
  assert.equal(runs[runs.length - 1].to, 1);
  for (let index = 1; index < runs.length; index += 1) assert.equal(runs[index].from, runs[index - 1].to);
  assert.deepEqual(trafficRuns({ geometry: mixed.geometry }), []);
  assert.deepEqual(trafficRuns(road(many(5, "unknown"))), []);
});

test("only the parts that are not clear are drawn over the road, end to end", () => {
  const line = mixed.geometry.coordinates;
  const { features } = trafficFeatures(mixed);
  assert.deepEqual(features.map((feature) => feature.properties.level), ["slow", "heavy"]);
  assert.deepEqual(features[0].geometry.coordinates[0], line[40]);
  assert.deepEqual(features[0].geometry.coordinates.at(-1), features[1].geometry.coordinates[0]);
  assert.deepEqual(features[1].geometry.coordinates.at(-1), line[62]);
  assert.deepEqual(trafficFeatures(null).features, []);
});

test("specks join the stretch before them", () => {
  const levels = [...many(200, "low"), "unknown", ...many(200, "low")];
  assert.deepEqual(trafficRuns(road(levels)).map((run) => run.level), ["clear"]);
});

test("the light goes the whole way and slows in traffic", () => {
  const pace = flightPace(trafficRuns(mixed));
  assert.equal(pace(0), 0);
  assert.ok(Math.abs(pace(1) - 1) < 1e-9);
  let before = 0;
  for (let moment = 0.01; moment <= 1; moment += 0.01) {
    assert.ok(pace(moment) > before);
    before = pace(moment);
  }
  const speedAt = (fraction) => {
    let moment = 0;
    while (pace(moment) < fraction) moment += 0.001;
    return pace(moment + 0.01) - pace(moment);
  };
  assert.ok(speedAt(0.2) / speedAt(0.55) > 2, "at least twice as slow in heavy traffic");
});

test("the line's colours are always something MapLibre accepts", () => {
  const runs = trafficRuns(mixed);
  for (const shown of [0, 0.0001, 0.2, runs[1].from, 0.5, 0.9999, 1]) {
    const [, , first, ...stops] = trafficGradient(runs, shown);
    assert.ok(first && stops.length >= 2 && stops.length % 2 === 0, `at ${shown}`);
    let last = 0;
    for (let index = 0; index < stops.length; index += 2) {
      assert.ok(stops[index] > last, `rising stops at ${shown}`);
      last = stops[index];
    }
  }
  assert.deepEqual(trafficGradient(runs, 0.2).slice(2), [TRAFFIC_COLORS.clear, 0.2, TRAFFIC_COLORS.unknown]);
  assert.equal(trafficGradient(runs, 1).includes(TRAFFIC_COLORS.unknown), false);
});

test("the camera starts where it was, closes in, and ends on the whole route", () => {
  const from = { center: [1, 2], zoom: 15, pitch: 58, bearing: 40 };
  const over = { center: [5, 6], zoom: 12 };
  const nearZoom = nearZoomFor(over.zoom);
  const at = (ms, point) => flightCamera(ms, { from, over, nearZoom, point });
  assert.deepEqual(at(0, [3, 3]), { center: [1, 2], zoom: 15, pitch: 58, bearing: 40 });
  assert.deepEqual(at(FLIGHT.inMs, [3, 3]), { center: [3, 3], zoom: 14, pitch: 0, bearing: 0 });
  assert.deepEqual(at(FLIGHT.inMs + FLIGHT.runMs + FLIGHT.outMs, [9, 9]), { center: [5, 6], zoom: 12, pitch: 0, bearing: 0 });
  assert.equal(nearZoomFor(16.5), 17.2);
  assert.equal(nearZoomFor(19), 19);
});

test("a point on the line is on the line, also far north", () => {
  const north = road(many(100, "low"), { lat: 69.6, lng: 18.9 });
  const at = pointOnLine(north.geometry.coordinates);
  assert.deepEqual(at(0), north.geometry.coordinates[0]);
  assert.deepEqual(at(1).map((value) => value.toFixed(6)), north.geometry.coordinates[100].map((value) => value.toFixed(6)));
  assert.ok(at(0.5)[1] > 69.6 && at(0.5)[1] < 69.7);
});

test("the message says the most important thing on the way", () => {
  const heavy = describeTraffic(mixed);
  assert.equal(heavy.kind, "heavy");
  assert.ok(Math.abs(heavy.aheadMeters - 5560) < 60);
  // 12 steps: 780 s in traffic where the clear road takes 96 s.
  assert.equal(heavy.addsMinutes, 11);
  const past = describeTraffic(mixed, { traveledMeters: 5800 });
  assert.equal(past.aheadMeters, 0);
  assert.equal(describeTraffic(mixed, { traveledMeters: 7200 }).kind, "clear");
  assert.equal(describeTraffic(road([...many(50, "low"), ...many(8, "moderate")])).kind, "slow");
  assert.equal(describeTraffic(road(many(50, "low"))).kind, "clear");
  assert.equal(describeTraffic(road([...many(50, "unknown"), ...many(10, "low")])).kind, "partly");
  assert.equal(describeTraffic(road(many(50, "unknown"))).kind, "none");
  assert.equal(describeTraffic({ geometry: mixed.geometry }).kind, "none");
});

test("without a clear part to compare with, no minutes are claimed", () => {
  const { kind, addsMinutes } = describeTraffic(road(many(30, "heavy")));
  assert.deepEqual([kind, addsMinutes], ["heavy", 0]);
});

test("a refresh speaks only when something changed", () => {
  const heavy = (addsMinutes) => ({ kind: "heavy", addsMinutes });
  assert.equal(trafficNews({ kind: "clear" }, heavy(4)), true);
  assert.equal(trafficNews(heavy(4), heavy(5)), false);
  assert.equal(trafficNews(heavy(4), heavy(8)), true);
  assert.equal(trafficNews(heavy(4), { kind: "clear" }), true);
  assert.equal(trafficNews({ kind: "clear" }, { kind: "partly" }), false);
  assert.equal(trafficNews({ kind: "clear" }, { kind: "none" }), false);
});
