import assert from "node:assert/strict";
import test from "node:test";

import { orderStages, quoteStages, stageState, tripStages } from "./kaiStatusStages.js";

const states = (progress) => progress.stages.map((_, index) => stageState(progress, index));

test("an order moves from ordered to shipped to delivered", () => {
  assert.deepEqual(states(orderStages("pending")), ["current", "next", "next"]);
  assert.deepEqual(states(orderStages("shipped")), ["done", "current", "next"]);
  assert.deepEqual(states(orderStages("completed")), ["done", "done", "done"]);
  assert.equal(orderStages("cancelled").stopped, true, "a cancelled order draws no line");
});

test("a ride and a delivery have their own words, from the trip's status", () => {
  const ride = tripStages({ tripType: "ride", rawStatus: "accepted" });
  assert.equal(ride.stages[1], "stageDriverComing");
  assert.deepEqual(states(ride), ["done", "current", "next", "next"]);
  const parcel = tripStages({ tripType: "delivery", rawStatus: "in_progress" });
  assert.equal(parcel.stages[3], "stageDelivered");
  assert.deepEqual(states(parcel), ["done", "done", "current", "next"]);
  assert.equal(tripStages({ rawStatus: "arrived" }).current, 1, "the driver at the pickup is still before the trip");
  assert.equal(tripStages({ rawStatus: "waiting_operator" }).current, 0);
});

test("a quote request moves from sent to price in to booked", () => {
  assert.deepEqual(states(quoteStages("requested")), ["current", "next", "next"]);
  assert.deepEqual(states(quoteStages("quoted")), ["done", "current", "next"]);
  assert.deepEqual(states(quoteStages("done")), ["done", "done", "done"]);
  assert.equal(quoteStages("declined").stopped, true);
});
