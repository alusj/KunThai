import assert from "node:assert/strict";
import test from "node:test";

import { leftToNextStop, packTripRoute, unpackTripRoute } from "./tripRoutePacket.js";

const road = (count, levels) => ({
  provider: "mapbox",
  geometry: { type: "LineString", coordinates: Array.from({ length: count }, (_, index) => [-0.187 + index * 0.00021, 5.6037 - index * 0.00013]) },
  congestion: levels,
  distanceMeters: 8787.3,
  durationSeconds: 1440.4,
});
const stops = { pickup: { lat: 5.6, lng: -0.18 }, dropoff: { lat: 5.55, lng: -0.2 } };

test("the passenger gets the same road, traffic and stops", () => {
  const route = road(6, ["low", "low", "heavy", "heavy", "unknown"]);
  const packet = JSON.parse(JSON.stringify(packTripRoute(route, stops)));
  const got = unpackTripRoute(packet);
  assert.deepEqual(got.route.congestion, route.congestion);
  assert.equal(got.route.provider, "mapbox");
  assert.deepEqual([got.route.distanceMeters, got.route.durationSeconds], [8787, 1440]);
  assert.deepEqual([got.pickup, got.dropoff], [stops.pickup, stops.dropoff]);
  got.route.geometry.coordinates.forEach(([lng, lat], index) => {
    const [wasLng, wasLat] = route.geometry.coordinates[index];
    assert.ok(Math.abs(lng - wasLng) < 1e-5 && Math.abs(lat - wasLat) < 1e-5);
  });
});

test("a very long road stays small, keeps its end and loses no jam", () => {
  const levels = Array(19_999).fill("low");
  levels[10_001] = "severe";
  const route = road(20_000, levels);
  const packet = packTripRoute(route, stops);
  assert.ok(JSON.stringify(packet).length < 60_000);
  const got = unpackTripRoute(packet);
  assert.equal(got.route.congestion.length, got.route.geometry.coordinates.length - 1);
  assert.ok(got.route.congestion.includes("severe"));
  const end = route.geometry.coordinates.at(-1);
  assert.ok(Math.abs(got.route.geometry.coordinates.at(-1)[0] - end[0]) < 1e-5);
});

test("a normal route carries no traffic, and anything unreadable is left out", () => {
  const plain = { ...road(5), provider: undefined, congestion: undefined };
  const got = unpackTripRoute(packTripRoute(plain, { dropoff: stops.dropoff }));
  assert.equal(got.route.congestion, undefined);
  assert.equal(got.route.provider, undefined);
  assert.equal(got.pickup, null);
  assert.equal(packTripRoute({ geometry: { coordinates: [[0, 0]] } }), null);
  for (const bad of [null, {}, { v: 2, line: [0, 0, 1, 1] }, { v: 1, line: [0, 0, 1] }, { v: 1, line: [99e9, 0, 1, 1] }, { v: 1, line: ["x", 0, 1, 1] }]) {
    assert.equal(unpackTripRoute(bad), null);
  }
});

test("the time shown is to the pickup first, then to the destination", () => {
  const legs = [{ distanceMeters: 3000, durationSeconds: 600 }, { distanceMeters: 9000, durationSeconds: 1200 }];
  assert.deepEqual(leftToNextStop({ meters: 12000, seconds: 1800, legs, pickupAhead: true }), { stop: "pickup", meters: 3000, seconds: 600 });
  const half = leftToNextStop({ meters: 10500, seconds: 1500, legs, pickupAhead: true });
  assert.deepEqual([half.meters, half.seconds], [1500, 300]);
  assert.deepEqual(leftToNextStop({ meters: 9000, seconds: 1200, legs, pickupAhead: false }), { stop: "dropoff", meters: 9000, seconds: 1200 });
  assert.equal(leftToNextStop({ meters: 9000, seconds: null, legs }).seconds, null);
  assert.equal(leftToNextStop({ meters: NaN, seconds: 5 }), null);
});

test("a road with KunThai's own traffic keeps its colours on the passenger's map", () => {
  const own = { geometry: { type: "LineString", coordinates: [[1, 1], [1, 1.01], [1, 1.02]] }, congestion: ["low", "heavy"], ownTraffic: true, distanceMeters: 2220, durationSeconds: 300 };
  const { route } = unpackTripRoute(JSON.parse(JSON.stringify(packTripRoute(own))));
  assert.deepEqual([route.ownTraffic, route.provider, route.congestion], [true, undefined, ["low", "heavy"]]);
  assert.equal(unpackTripRoute(packTripRoute({ ...own, ownTraffic: undefined })).route.ownTraffic, undefined);
});
