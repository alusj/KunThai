import assert from "node:assert/strict";
import test from "node:test";

import { createRouteMeter, livePacks, normalizeLiveStatus, shouldSendProgress, suggestedPack, tripNeedsMore } from "./liveRoutingModel.js";

const status = normalizeLiveStatus({ available: true, on: true, buying: true, meters_left: 8000, credits: 12, meters_per_credit: 20000 });

test("anything but a clear yes from the server means live routing is not there", () => {
  for (const row of [null, undefined, {}, { available: false, meters_left: 9 }, { available: "true" }]) {
    assert.deepEqual(normalizeLiveStatus(row), { available: false });
  }
});

test("the packs are 100, 200 and 400 km for 5, 10 and 20 credits", () => {
  assert.deepEqual(livePacks(status).map((pack) => [pack.meters / 1000, pack.credits]), [[100, 5], [200, 10], [400, 20]]);
});

test("a trip longer than what is left asks first, with a pack that covers it", () => {
  assert.equal(tripNeedsMore(status, 24000), true);
  assert.equal(tripNeedsMore(status, 7000), false);
  assert.equal(tripNeedsMore({ available: false }, 7000), false);
  assert.equal(suggestedPack(status, 24000).meters, 100000);
  assert.equal(suggestedPack(status, 150000).meters, 200000);
  assert.equal(suggestedPack(status, 900000).meters, 400000);
});

test("distance is sent every 500 m, or each minute while there is something to send", () => {
  const base = { sentMeters: 1000, sentAt: 0, now: 10_000 };
  assert.equal(shouldSendProgress({ ...base, meters: 1499 }), false);
  assert.equal(shouldSendProgress({ ...base, meters: 1500 }), true);
  assert.equal(shouldSendProgress({ ...base, meters: 1100, now: 60_000 }), true);
  assert.equal(shouldSendProgress({ ...base, meters: 1000, now: 900_000 }), false);
});

test("only new ground on the drawn route counts", () => {
  const meter = createRouteMeter();
  const [road, other] = [{}, {}];
  assert.equal(meter(road, 5000, 1000), 0, "the first position is where counting starts");
  assert.equal(meter(road, 4980, 2000), 20);
  assert.equal(meter(road, 4995, 3000), 0, "GPS slipping back");
  assert.equal(meter(road, 4975, 4000), 5, "only what is new");
  assert.equal(Math.round(meter(road, 1000, 5000)), 70, "a GPS jump");
  assert.equal(meter(other, 9000, 6000), 0, "a new route");
  assert.equal(meter(other, 8990, 7000), 10);
  assert.equal(meter(null, 10, 8000) + meter(other, NaN, 9000), 0);
});
