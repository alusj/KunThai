import assert from "node:assert/strict";
import test from "node:test";

import { bookingServiceFor, fleetServices } from "./fleetServiceOffer.js";
import { deliveryBookingFields, deliveryGap, EMPTY_DELIVERY_FIELDS, handoverPerson, parcelLine, receiverPerson, senderIdentity } from "./deliveryBooking.js";

const labels = { kinds: { food: "Food", documents: "Documents" }, sizes: { small: "Small, fits in a bag" }, fragile: "Can break" };
const sender = { name: "Test Sender", phone: "+23276000001" };
const full = {
  ...EMPTY_DELIVERY_FIELDS,
  pickup: "Lumley", dropoff: "Aberdeen", phone: "+23276000001",
  parcelKind: "food", parcelSize: "small", packageDescription: "2 cooked meals",
  receiverName: "Test Receiver", receiverPhone: "+23276000002",
};

test("the service the person came for wins when the operator offers it", () => {
  const both = { acceptsRide: true, acceptsDelivery: true };
  assert.equal(bookingServiceFor(both, "delivery"), "delivery", "Send Delivery is never turned into a ride");
  assert.equal(bookingServiceFor(both, "ride"), "ride");
  assert.equal(bookingServiceFor(both, "topRated"), "ride");
  assert.equal(bookingServiceFor({ acceptsRide: false, acceptsDelivery: true }, "ride"), "delivery");
  assert.deepEqual(fleetServices(both), ["ride", "delivery"]);
  assert.deepEqual(fleetServices({ acceptsRide: false, acceptsDelivery: true }), ["delivery"]);
});

test("a filled delivery is ready, and what is missing is named in order", () => {
  assert.equal(deliveryGap(full, { sender }), null);
  assert.equal(deliveryGap({ ...full, pickup: "" }, { sender }).key, "pickup");
  assert.deepEqual(deliveryGap({ ...full, parcelKind: "", packageDescription: "" }, { sender }), { key: "what", field: "parcel" });
  assert.equal(deliveryGap({ ...full, parcelKind: "other", packageDescription: "" }, { sender }).key, "describe");
  assert.equal(deliveryGap({ ...full, parcelSize: "" }, { sender }).key, "size");
  assert.equal(deliveryGap({ ...full, receiverName: "" }, { sender }).key, "receiverName");
  assert.equal(deliveryGap({ ...full, receiverPhone: "12" }, { sender }).key, "receiverPhone");
  assert.equal(deliveryGap({ ...full, dropoff: "" }, { sender }).key, "dropoff");
});

test("someone else handing the parcel over is asked for by name and phone", () => {
  const other = { ...full, handover: "other", passengerName: "", phone: "" };
  assert.equal(deliveryGap(other, { sender }).key, "handName");
  assert.equal(deliveryGap({ ...other, passengerName: "Shop" }, { sender }).key, "handPhone");
  assert.deepEqual(handoverPerson({ ...other, passengerName: "Shop", phone: "+23276000003" }, sender), { name: "Shop", phone: "+23276000003" });
  assert.deepEqual(handoverPerson(full, sender), { name: "Test Sender", phone: "+23276000001" });
});

test("a parcel can go between two other people, or come to the sender", () => {
  const between = { ...full, handover: "other", passengerName: "Fatu", phone: "+23276000003" };
  const fields = deliveryBookingFields(between, sender, labels);
  assert.deepEqual([fields.passengerName, fields.phone], ["Fatu", "+23276000003"], "the rider collects from Fatu");
  assert.deepEqual([fields.receiverName, fields.receiverPhone], ["Test Receiver", "+23276000002"]);
  assert.equal(fields.senderName, "Test Sender", "the booker stays the one who answers for the parcel");

  const toMe = { ...between, receives: "me", receiverName: "", receiverPhone: "" };
  assert.equal(deliveryGap(toMe, { sender }), null);
  assert.deepEqual(receiverPerson(toMe, sender), { name: "Test Sender", phone: "+23276000001" });
  assert.equal(deliveryGap(toMe, { sender: { name: "Test Sender", phone: "" } }).key, "yourPhone");
  assert.equal(deliveryGap({ ...toMe, receives: "other" }, { sender }).key, "receiverName");
});

test("the rider reads the parcel in one line", () => {
  assert.equal(parcelLine(full, labels), "Food: 2 cooked meals. Small, fits in a bag");
  assert.equal(parcelLine({ ...full, packageDescription: "", fragile: true }, labels), "Food. Small, fits in a bag. Can break");
  assert.equal(parcelLine({ parcelKind: "other", packageDescription: "A drum." }, labels), "A drum");
});

test("a delivery never carries passengers or hours", () => {
  const fields = deliveryBookingFields({ ...full, passengers: "3", bookingMethod: "time", bookedHours: "4", senderConfirmed: true }, sender, labels);
  assert.equal(fields.passengers, "1");
  assert.equal(fields.bookingMethod, "distance");
  assert.equal(fields.bookedHours, null);
  assert.equal(fields.senderName, "Test Sender");
  assert.equal(fields.senderConfirmed, true);
  assert.equal(fields.receiverName, "Test Receiver");
});

test("the sender is the KunThai account", () => {
  assert.deepEqual(
    senderIdentity({ firstName: "Test", lastName: "Sender", phone: "+1" }, { email_confirmed_at: "2026-01-01" }),
    { name: "Test Sender", phone: "+1", avatarUrl: "", confirmed: true },
  );
  assert.equal(senderIdentity({ displayName: "A" }, {}).confirmed, false);
});
