import assert from "node:assert/strict";
import test from "node:test";

import { guideProgress, orderProgress, quoteProgress, tripProgress } from "./kaiSessionProgress.js";

test("a ride booking counts what the first sentence already said", () => {
  const start = tripProgress({ dropoff: "Upgun", passengers: "3", pickupTime: "now" }, { step: "vehicle" });
  assert.deepEqual([start.done, start.total], [3, 8]);
  // The saved contact is filled before KAI asks to use it: not done yet.
  const asking = tripProgress({ dropoff: "Upgun", phone: "+23276000000" }, { step: "contact" });
  assert.equal(asking.done, 1);
  assert.equal(tripProgress({}, { step: "summary" }).fraction, 1);
});

test("a parcel counts both people and the parcel, never passengers", () => {
  const start = tripProgress({ mode: "delivery", dropoff: "Upgun", fleetType: "Motorcycle", parcelKind: "food", ownPhone: "+23276000000" }, { step: "handover" });
  assert.deepEqual([start.done, start.total], [2, 9]);
  const later = tripProgress({ mode: "delivery", kind: "operator", fleet: { pricePerHour: 50 }, dropoff: "Upgun", handover: "me", ownPhone: "+23276000000", pickup: "Lumley", parcelKind: "food", parcelSize: "small", fragile: false, receives: "other", receiverName: "Musa" }, { step: "receiverPhone" });
  assert.deepEqual([later.done, later.total], [5, 8]);
});

test("an operator booking has no fare, and billing only when the operator charges by the hour", () => {
  assert.equal(tripProgress({ kind: "operator", fleet: { pricePerHour: 0 } }).total, 7);
  assert.equal(tripProgress({ kind: "operator", fleet: { pricePerHour: 50 } }).total, 8);
});

test("an order counts the address or the pickup note, whichever applies", () => {
  const delivery = orderProgress({ quantity: 2, fulfillment: "delivery", address: "12 Main Rd" }, { step: "contact" });
  assert.deepEqual([delivery.done, delivery.total], [3, 5]);
  const pickup = orderProgress({ quantity: 2, fulfillment: "pickup" }, { step: "pickupNote" });
  assert.equal(pickup.done, 2);
  assert.equal(orderProgress({}, { step: "summary" }).ready, true);
});

test("a quote request asks the service only when the provider offers several", () => {
  assert.equal(quoteProgress({}, null, { categories: ["plumbing"] }).total, 4);
  const several = quoteProgress({ category: "plumbing", description: "Tap drips" }, { step: "when" }, { categories: ["plumbing", "electrical"] });
  assert.deepEqual([several.done, several.total], [2, 5]);
});

test("form filling counts parts of the form", () => {
  assert.deepEqual(guideProgress({ sectionOrder: ["a", "b", "c"], sectionIndex: 1 }), { done: 2, total: 3, ready: false, fraction: 1 / 3, parts: true });
  assert.equal(guideProgress({}).total, 0);
});
