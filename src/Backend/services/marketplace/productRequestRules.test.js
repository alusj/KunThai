import assert from "node:assert/strict";
import test from "node:test";

import {
  daysLeftKey,
  keepRequestPlaces,
  phoneDigits,
  productIsOutOfStock,
  productRequestDaysLeft,
  productRequestErrorKey,
  telLink,
  validateProductRequestDraft,
  whatsappLink,
} from "./productRequestRules.js";

test("database refusals map to the reader's message", () => {
  assert.equal(productRequestErrorKey({ message: "KT_REQUEST_LIMIT" }), "errorLimit");
  assert.equal(productRequestErrorKey({ message: "x", details: "KT_REQUEST_PHONE" }), "errorPhone");
  assert.equal(productRequestErrorKey({ message: "KT_REQUEST_ANSWERED" }), "errorAnswered");
  assert.equal(productRequestErrorKey({ message: "something else" }), "");
});

test("a request needs a name, a category and a phone", () => {
  assert.deepEqual(validateProductRequestDraft({ name: "iPhone 15", category: "Electronics", phone: "+232 76 123 456" }), []);
  assert.deepEqual(validateProductRequestDraft({ name: "i", category: "", phone: "call me" }), ["name", "category", "phone"]);
  assert.deepEqual(validateProductRequestDraft({ name: "Sofa", category: "Furniture", phone: "+232 76 123 456" }, { phoneValid: false }), ["phone"]);
});

test("days left counts whole days and never goes below zero", () => {
  const now = Date.parse("2026-12-21T10:00:00Z");
  assert.equal(productRequestDaysLeft("2026-12-28T10:00:00Z", now), 7);
  assert.equal(productRequestDaysLeft("2026-12-21T20:00:00Z", now), 0);
  assert.equal(productRequestDaysLeft("2026-12-20T10:00:00Z", now), 0);
  assert.equal(productRequestDaysLeft(null, now), 0);
});

test("phone links keep the number as typed", () => {
  assert.equal(phoneDigits("+232 (76) 123-456"), "23276123456");
  assert.equal(telLink("+232 76 123 456"), "tel:+23276123456");
  assert.equal(telLink(""), "");
  assert.equal(whatsappLink("+232 76 123 456"), "https://wa.me/23276123456");
  assert.match(whatsappLink("+232 76 123 456", "Hi"), /\?text=Hi$/);
});

test("only a stocked product with none left counts as out of stock", () => {
  assert.equal(productIsOutOfStock({ stock: 0 }), true);
  assert.equal(productIsOutOfStock({ stock: "0" }), true);
  assert.equal(productIsOutOfStock({ stock: 3 }), false);
  assert.equal(productIsOutOfStock({ stock: null }), false);
  assert.equal(productIsOutOfStock({}), false);
  assert.equal(productIsOutOfStock({ stock: 0 }, { isBooking: true }), false);
});

test("one day left is said in its own words", () => {
  assert.deepEqual([0, 1, 2, 7].map(daysLeftKey), ["lastDay", "oneDayLeft", "daysLeft", "daysLeft"]);
});

test("a request just answered keeps its place when the list is read again", () => {
  const shown = [{ id: "a", answer: "have", answeredHere: true }, { id: "b", answer: "pending" }, { id: "c", answer: "pending" }];
  // The server puts answered ones last, and "c" was closed by its buyer.
  const next = [{ id: "new", answer: "pending" }, { id: "b", answer: "pending" }, { id: "a", answer: "have" }];
  assert.deepEqual(keepRequestPlaces(next, shown), [
    { id: "new", answer: "pending" },
    { id: "a", answer: "have", answeredHere: true },
    { id: "b", answer: "pending" },
  ]);
  assert.deepEqual(keepRequestPlaces(next, []), next);
});
