import assert from "node:assert/strict";
import test from "node:test";

import {
  LIVE_ROUTE_SETTINGS, chooseFreshRoute, followsSameRoad, hasLiveTraffic, liveEtaSeconds,
  shouldRefreshLiveRoute, trafficOnRoute, trafficSecondsLeft,
} from "./liveRouteUpdates.js";

const north = [[-13.2, 8.4], [-13.2, 8.41], [-13.2, 8.42], [-13.2, 8.43]];
const east = [[-13.2, 8.4], [-13.18, 8.4], [-13.18, 8.43], [-13.2, 8.43]];
const live = (coordinates, durationSeconds, extra = {}) => ({
  provider: "mapbox", geometry: { type: "LineString", coordinates }, durationSeconds,
  congestion: coordinates.slice(1).map(() => "low"), ...extra,
});

test("fresh traffic waits for its time and about a kilometre of new ground", () => {
  const ready = { route: live(north, 600), live: true, now: 1e6, lastFetchedAt: 1e6 - LIVE_ROUTE_SETTINGS.refreshMs, movedMeters: 1200, remainingMeters: 3000, moving: true };
  assert.equal(shouldRefreshLiveRoute(ready), true);
  for (const change of [
    { live: false }, { lastFetchedAt: 1e6 - 1000 }, { movedMeters: 900 }, { remainingMeters: 200 }, { moving: false }, { visible: false },
    { arrived: true }, { busy: true }, { onRoute: false }, { ownRoad: true }, { route: { ...live(north, 600), congestion: undefined } },
  ]) assert.equal(shouldRefreshLiveRoute({ ...ready, ...change }), false, JSON.stringify(change));
});

test("a normal route is tried again as a live one, unless a pause is running", () => {
  const normal = { route: { geometry: {} }, live: true, now: 1e6, lastFetchedAt: 1e6 - LIVE_ROUTE_SETTINGS.retryMs, movedMeters: 0, remainingMeters: 3000 };
  assert.equal(shouldRefreshLiveRoute(normal), true);
  assert.equal(shouldRefreshLiveRoute({ ...normal, mayRetry: false }), false);
  assert.equal(shouldRefreshLiveRoute({ ...normal, live: false }), false);
  assert.equal(shouldRefreshLiveRoute({ ...normal, lastFetchedAt: 1e6 - 1000 }), false);
});

test("the same road is recognised from further along it, another road is not", () => {
  assert.equal(followsSameRoad([[-13.2, 8.412], [-13.2, 8.43]], north), true);
  assert.equal(followsSameRoad(east, north), false);
});

test("the drawn road is kept unless another is clearly quicker", () => {
  const slight = chooseFreshRoute(live(east, 570, { alternatives: [live(north, 600)] }), north);
  assert.equal(slight.changedRoad, false);
  assert.equal(slight.route.durationSeconds, 600);
  const clear = chooseFreshRoute(live(east, 400, { alternatives: [live(north, 700)] }), north);
  assert.equal(clear.changedRoad, true);
  assert.equal(clear.savedSeconds, 300);
  const gone = chooseFreshRoute(live(east, 400), north);
  assert.deepEqual([gone.changedRoad, gone.savedSeconds], [true, null]);
});

test("time left counts down along the line and includes junction time", () => {
  const route = live(north, 660, { segmentSeconds: [100, 200, 300] });
  assert.equal(Math.round(trafficSecondsLeft(route, 0)), 660);
  assert.equal(Math.round(trafficSecondsLeft(route, 1)), 550);
  assert.equal(Math.round(trafficSecondsLeft(route, 1, { lat: 8.415, lng: -13.2 })), 440);
  assert.equal(trafficSecondsLeft({ ...route, provider: undefined }, 0), null);
});

test("drivers get the traffic time, walkers their own pace, other routes as before", () => {
  const base = { trafficSeconds: 300, measuredSeconds: 2000, started: true, topSpeedMps: 9 };
  assert.equal(liveEtaSeconds(base), 300);
  assert.equal(liveEtaSeconds({ ...base, topSpeedMps: 1.4 }), 2000);
  assert.equal(liveEtaSeconds({ ...base, started: false, measuredSeconds: null, topSpeedMps: 0 }), 300);
  assert.equal(liveEtaSeconds({ ...base, trafficSeconds: null, measuredSeconds: null }), null);
});

test("traffic is only called slow or normal when it is known", () => {
  const seconds = { segmentSeconds: [100, 100, 100] };
  assert.equal(trafficOnRoute(live(north, 1, { ...seconds, congestion: ["low", "severe", "low"] })), "slow");
  assert.equal(trafficOnRoute(live(north, 1, { ...seconds, congestion: ["low", "low", "low"] })), "normal");
  assert.equal(trafficOnRoute(live(north, 1, { ...seconds, congestion: ["unknown", "unknown", "low"] })), null);
});

test("works the same everywhere in the world", () => {
  const places = {
    Freetown: [-13.23, 8.48], London: [-0.12, 51.5], "New York": [-74, 40.7], "Sao Paulo": [-46.6, -23.5], Nairobi: [36.8, -1.28],
    Mumbai: [72.8, 19], Tokyo: [139.7, 35.7], Sydney: [151.2, -33.9], Tromso: [18.95, 69.6], "Fiji, across the date line": [179.999, -16.8],
  };
  const wrap = (lng) => (lng > 180 ? lng - 360 : lng);
  for (const [name, [lng, lat]] of Object.entries(places)) {
    const across = Array.from({ length: 12 }, (_, i) => [wrap(lng + i * 0.002), lat]);
    const other = across.map(([x, y]) => [x, y + 0.01]);
    assert.equal(followsSameRoad(across.slice(3), across), true, name);
    assert.equal(followsSameRoad(other, across), false, name);
    const route = live(across, 1100, { segmentSeconds: Array(11).fill(100) });
    const middle = { lat, lng: wrap(lng + 0.011) };
    assert.equal(Math.round(trafficSecondsLeft(route, 5, middle)), 550, name);
  }
});

test("a country or road without traffic data never claims it", () => {
  const route = live(north, 600, { congestion: ["unknown", "unknown", "unknown"], segmentSeconds: [200, 200, 200] });
  assert.equal(hasLiveTraffic(route), false);
  assert.equal(trafficSecondsLeft(route, 0), null);
  assert.equal(trafficOnRoute(route), null);
  assert.equal(shouldRefreshLiveRoute({ route, now: 1e9, lastFetchedAt: 0, movedMeters: 900, remainingMeters: 9000, moving: true }), false);
});

test("an offered road is the person's to choose: only the drawn road's times change", () => {
  const faster = live(east, 400, { alternatives: [live(north, 700)] });
  const kept = chooseFreshRoute(faster, north, { mayChangeRoad: false });
  assert.deepEqual([kept.changedRoad, kept.route.durationSeconds], [false, 700]);
  assert.equal(chooseFreshRoute(live(east, 400), north, { mayChangeRoad: false }), null);
});

test("two different city-to-city roads are compared without holding up the phone", () => {
  const road = (shift) => Array.from({ length: 15000 }, (_, i) => {
    const f = i / 14999;
    return [3.4 + f * 5.4 + 0.002 * Math.sin(i / 9), 6.5 + shift * Math.sin(Math.PI * f) + 0.001 * Math.cos(i / 7)];
  });
  const [drawn, other] = [road(0), road(0.12)];
  const started = performance.now();
  assert.equal(followsSameRoad(other, drawn), false);
  assert.equal(followsSameRoad(drawn.slice(4000), drawn), true);
  // Point against point this took about 17 seconds.
  assert.ok(performance.now() - started < 3000);
});
