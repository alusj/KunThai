import assert from "node:assert/strict";
import test from "node:test";

import { deliveryItemsOf, deliverySetupDraft, deliverySetupGap, deliverySetupPatch, deliveryVehicle, needsDeliverySetup } from "./deliverySetup.js";

test("a rider is asked before their first deliveries, and only then", () => {
  const riding = { answers: { helmet: "Yes", deliveryBox: "Yes" }, category: "Transport" };
  assert.equal(needsDeliverySetup(riding), true, "the registration's own Yes is not an answer");
  assert.equal(needsDeliverySetup({ ...riding, wasAccepting: true }), false, "already delivering");
  assert.equal(needsDeliverySetup({ ...riding, answers: { deliveryReadyAt: "2026-12-26" } }), false, "answered before");
  assert.equal(needsDeliverySetup({ answers: {}, category: "Both" }), false);
  assert.equal(needsDeliverySetup({ answers: {}, category: "Ride and delivery" }), false);
});

test("the questions follow the vehicle", () => {
  assert.equal(deliveryVehicle("Motorcycle"), "bike");
  assert.equal(deliveryVehicle("tricycle"), "tricycle");
  assert.equal(deliveryVehicle("Car"), "van");
});

test("a yes needs its photo, a no asks how parcels are carried", () => {
  const draft = deliverySetupDraft({ answers: { deliveryBox: "Yes" }, fleetType: "Motorcycle" });
  assert.equal(deliverySetupGap(draft), "storage");
  assert.equal(deliverySetupGap({ ...draft, storage: "yes" }), "photo");
  assert.equal(deliverySetupGap({ ...draft, storage: "yes" }, { hasPhoto: true }), "items");
  assert.equal(deliverySetupGap({ ...draft, storage: "no" }), "carry");
  assert.equal(deliverySetupGap({ ...draft, storage: "no", carry: "bag", itemsOther: "Phones" }), "load");
  assert.equal(deliverySetupGap({ ...draft, storage: "no", carry: "bag", items: ["food"], maxLoad: 10 }), "agree");
  assert.equal(deliverySetupGap({ ...draft, storage: "no", carry: "bag", items: ["food"], maxLoad: 10, agreed: true }), "");
});

test("the answers are saved beside the ones already there", () => {
  const draft = { storage: "yes", carry: "", items: ["food", "documents"], itemsOther: "Cakes", maxLoad: 20, agreed: true };
  const patch = deliverySetupPatch(draft, { answers: { helmet: "Yes" }, fleetType: "Motorcycle", now: "T" });
  assert.equal(patch.answers.helmet, "Yes");
  assert.equal(patch.answers.deliveryBox, "Yes");
  assert.equal(patch.answers.deliveryReadyAt, "T");
  assert.equal(patch.deliveryBodyType, "Delivery box");
  assert.equal(patch.maxLoad, "20 kg");
  assert.deepEqual(deliveryItemsOf(patch.answers), ["food", "documents", "Cakes"]);
  assert.deepEqual(deliverySetupDraft({ answers: patch.answers, fleetType: "Motorcycle", maxLoad: patch.maxLoad }), draft);
  assert.equal(deliverySetupPatch({ ...draft, storage: "no", carry: "seat" }, { fleetType: "Car" }).deliveryBodyType, "Passenger + cargo");
  assert.deepEqual(deliveryItemsOf(null), []);
});
