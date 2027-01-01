import assert from "node:assert/strict";
import { test } from "node:test";

import { buildMapboxUrl, getMapboxRoute, mapboxDailyLimit, normalizeMapboxRoute } from "./mapboxDirections.js";

const start = { lat: 8.48, lng: -13.23 };
const end = { lat: 8.46, lng: -13.2 };
const route = {
  distance: 4000,
  duration: 600,
  geometry: { type: "LineString", coordinates: [[-13.23, 8.48], [-13.21, 8.47], [-13.2, 8.46]] },
  legs: [{ annotation: { congestion: ["low", "severe"], duration: [200.04, 380] } }],
};
const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

test("the request is traffic-aware, longitude first, and sets off the way the vehicle faces", () => {
  const url = new URL(buildMapboxUrl({ token: "tok", start, end, heading: 370, alternatives: true }));
  assert.equal(url.pathname, "/directions/v5/mapbox/driving-traffic/-13.23,8.48;-13.2,8.46");
  assert.equal(url.searchParams.get("bearings"), "10,60;");
  assert.equal(url.searchParams.get("alternatives"), "true");
  assert.equal(url.searchParams.get("annotations"), "congestion,duration");
  assert.equal(new URL(buildMapboxUrl({ token: "tok", start, end })).searchParams.has("bearings"), false);
});

test("a pickup on the way is one request, with one bearing entry for each place", () => {
  const url = new URL(buildMapboxUrl({ token: "tok", start, via: [{ lat: 8.47, lng: -13.21 }], end, heading: 90, alternatives: true }));
  assert.equal(url.pathname, "/directions/v5/mapbox/driving-traffic/-13.23,8.48;-13.21,8.47;-13.2,8.46");
  assert.equal(url.searchParams.get("bearings"), "90,60;;");
  assert.equal(url.searchParams.get("alternatives"), "false");
});

test("a route carries traffic only when it matches the line", () => {
  const good = normalizeMapboxRoute(route);
  assert.deepEqual(good.congestion, ["low", "severe"]);
  assert.deepEqual(good.segmentSeconds, [200, 380]);
  const mismatched = normalizeMapboxRoute({ ...route, legs: [{ annotation: { congestion: ["low"], duration: [1] } }] });
  assert.equal(mismatched.congestion, undefined);
  assert.equal(mismatched.segmentSeconds, undefined);
});

test("a heading no road matches is dropped and asked again", async () => {
  const urls = [];
  const result = await getMapboxRoute({
    token: "tok", start, end, heading: 90,
    fetchImpl: async (url) => {
      urls.push(url);
      return answer(urls.length === 1 ? { code: "NoSegment" } : { code: "Ok", routes: [route, route] });
    },
  });
  assert.equal(urls.length, 2);
  assert.ok(!urls[1].includes("bearings"));
  assert.equal(result.provider, "mapbox");
  assert.equal(result.alternatives.length, 1);
});

test("errors never contain the token", async () => {
  await assert.rejects(
    getMapboxRoute({ token: "secret-token", start, end, fetchImpl: async () => answer({ message: "no" }, 401) }),
    (error) => !String(error.message).includes("secret-token"),
  );
});

test("the daily limit has a safe default", () => {
  assert.equal(mapboxDailyLimit({}), 300);
  assert.equal(mapboxDailyLimit({ MAPBOX_DAILY_REQUEST_LIMIT: "" }), 300);
  assert.equal(mapboxDailyLimit({ MAPBOX_DAILY_REQUEST_LIMIT: "abc" }), 300);
  assert.equal(mapboxDailyLimit({ MAPBOX_DAILY_REQUEST_LIMIT: "500" }), 500);
});
