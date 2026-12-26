import assert from "node:assert/strict";
import test from "node:test";

import { DELIVERY_PARTS, deliveryDraftFields, deliverySummary, nextDeliveryStep } from "./kaiDeliverySteps.js";
import { deliveryGap, EMPTY_DELIVERY_FIELDS } from "../../../components/services/deliveryBooking.js";

const validPhone = (value) => String(value || "").replace(/\D/g, "").length >= 8;
const next = (data, part = "") => nextDeliveryStep(data, { part, validPhone });
const ME = { ownName: "Aminata Kamara", ownPhone: "+232 76 123456" };

test("KAI asks who hands it over, where, what, how big, whether it breaks, and who receives it", () => {
  const data = { ...ME };
  const asked = [];
  const answers = {
    handover: { handover: "me" },
    pickup: { pickup: "12 Main Rd" },
    parcelKind: { parcelKind: "food" },
    parcelSize: { parcelSize: "small" },
    fragile: { fragile: false },
    receives: { receives: "other" },
    receiverName: { receiverName: "Musa" },
    receiverPhone: { receiverPhone: "+232 77 000111" },
  };
  for (let step = next(data); step; step = next(data)) {
    asked.push(step);
    Object.assign(data, answers[step]);
  }
  assert.deepEqual(asked, Object.keys(answers));
});

test("someone else handing it over gives their own name and number, and the sender's is not asked", () => {
  assert.equal(next({ handover: "other" }), "giverName");
  assert.equal(next({ handover: "other", giverName: "Musa" }), "giverPhone");
  assert.equal(next({ handover: "other", giverName: "Musa", giverPhone: "+232 77 000111" }), "pickup");
});

test("the account's name and number are used, and asked only when they are missing", () => {
  assert.equal(next({ handover: "me" }, "sender"), "ownName");
  assert.equal(next({ handover: "me", ownName: "Aminata" }, "sender"), "ownPhone");
  assert.equal(next({ handover: "me", ...ME }, "sender"), "");
  assert.equal(next({ receives: "me", ...ME }, "receiver"), "");
});

test("'something else' has to be described, the named kinds do not", () => {
  assert.equal(next({ parcelKind: "other" }, "parcel"), "package");
  assert.equal(next({ parcelKind: "other", packageDescription: "car parts" }, "parcel"), "parcelSize");
  assert.equal(next({ parcelKind: "documents" }, "parcel"), "parcelSize");
});

test("changing one row asks only that row again, and the sender's own number too", () => {
  const done = { ...ME, handover: "me", pickup: "12 Main Rd", parcelKind: "food", parcelSize: "small", fragile: false, receives: "other", receiverName: "Musa", receiverPhone: "+232 77 000111" };
  assert.equal(next(done), "");
  const parcel = { ...done, ...DELIVERY_PARTS.parcel };
  assert.equal(next(parcel, "parcel"), "parcelKind");
  assert.equal(next(parcel, "receiver"), "");
  assert.equal(next({ ...done, ...DELIVERY_PARTS.sender, handover: "me", checkOwn: true }, "sender"), "ownPhone");
});

test("the filled form has nothing left to add but the sender's own confirmation", () => {
  const answers = { ...ME, handover: "other", giverName: "Musa", giverPhone: "+232 77 000111", parcelKind: "food", packageDescription: "2 cooked meals", parcelSize: "small", fragile: true, receives: "me" };
  const form = { ...EMPTY_DELIVERY_FIELDS, pickup: "12 Main Rd", dropoff: "Lumley", ...deliveryDraftFields(answers) };
  assert.equal(deliveryGap(form, { sender: { name: ME.ownName, phone: ME.ownPhone }, validPhone }), null);
  assert.equal(form.senderConfirmed, false);
  assert.deepEqual([form.passengerName, form.receiverName, form.receiverPhone], ["Musa", ME.ownName, ME.ownPhone]);
  assert.equal("bookedHours" in form, false);
});

test("the summary says the parcel in one line and both people with their numbers", () => {
  const labels = { kinds: { food: "Food" }, sizes: { small: "Small: Fits in a bag" }, fragile: "It can break" };
  const rows = deliverySummary({ ...ME, handover: "me", parcelKind: "food", packageDescription: "2 cooked meals", parcelSize: "small", fragile: true, receives: "other", receiverName: "Musa", receiverPhone: "+232 77 000111" }, labels);
  assert.deepEqual(rows, {
    sender: "Aminata Kamara · +232 76 123456",
    parcel: "Food: 2 cooked meals. Small: Fits in a bag. It can break",
    receiver: "Musa · +232 77 000111",
  });
});
