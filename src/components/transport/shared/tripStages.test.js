import assert from "node:assert/strict";
import test from "node:test";

import { stageIndex, stageStates, tripPatchForStep, tripStages, withSavedSteps } from "./tripStages.js";

const states = (...args) => stageStates(...args).map((stage) => stage.state);

test("a delivery has its own stages, two of them behind a code", () => {
  assert.deepEqual(tripStages("delivery").map((stage) => stage.key), ["requested", "accepted", "in_progress", "completed"]);
  assert.deepEqual(tripStages("delivery").filter((stage) => stage.code).map((stage) => stage.key), ["in_progress", "completed"]);
  assert.equal(tripStages("ride").length, 5);
  assert.equal(stageIndex("arrived", "delivery"), 1, "a parcel has no Arrived stage");
  assert.equal(stageIndex("cancelled", "ride"), -1);
});

test("the line moves the moment a button is tapped", () => {
  assert.deepEqual(states("accepted", "ride"), ["done", "now", "next", "next", "next"]);
  assert.deepEqual(states("accepted", "ride", "arrived"), ["done", "done", "saving", "next", "next"]);
  assert.deepEqual(states("requested", "delivery", "accepted"), ["done", "saving", "next", "next"]);
  assert.deepEqual(states("accepted", "delivery", "parcel_collected"), ["done", "done", "saving", "next"]);
  assert.deepEqual(states("completed", "delivery"), ["done", "done", "done", "done"]);
  // Asking to start stays on Arrived until the passenger agrees.
  assert.deepEqual(states("arrived", "ride", "start_requested"), ["done", "done", "now", "next", "next"]);
  assert.deepEqual(states("accepted", "ride", "cancelled"), ["done", "now", "next", "next", "next"]);
});

test("a saved step is applied without loading the list again", () => {
  assert.deepEqual(tripPatchForStep("arrived"), { status: "arrived" });
  assert.equal(tripPatchForStep("parcel_collected", "T").status, "in_progress");
  assert.equal(tripPatchForStep("parcel_delivered", "T").completed_at, "T");
  assert.deepEqual(tripPatchForStep("on_the_way", "T"), { operator_on_way_at: "T" });
});

test("an older copy of the list never takes a trip back a step", () => {
  const saved = new Map([["1", { row: { status: "arrived" }, at: 1000 }], ["2", { row: { status: "cancelled" }, at: 1000 }]]);
  const rows = [{ id: "1", status: "accepted" }, { id: "2", status: "requested" }, { id: "3", status: "requested" }];
  assert.deepEqual(withSavedSteps(rows, saved, 2000), [{ id: "1", status: "arrived" }, { id: "3", status: "requested" }]);
  assert.deepEqual(withSavedSteps([{ id: "1", status: "in_progress" }], saved, 2000), [{ id: "1", status: "in_progress" }]);
  assert.deepEqual(withSavedSteps(rows, saved, 20000), rows, "after a few seconds the server is right");
});
