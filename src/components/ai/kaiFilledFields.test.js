import assert from "node:assert/strict";
import test from "node:test";

import { changedKeys, kaiFilledKeys } from "./kaiFilledFields.js";

test("only fields KAI gave an answer for are marked", () => {
  const order = { quantity: 3, fulfillment: "pickup", buyerName: "Sample Buyer", phone: "", address: "  ", note: "", coordinates: null };
  assert.deepEqual(kaiFilledKeys(order, ["quantity", "fulfillment", "buyerName", "phone", "address", "note"]), ["quantity", "fulfillment", "buyerName"]);
  assert.deepEqual(kaiFilledKeys({ photos: [] }, ["photos"]), [], "no photos picked, no mark");
  assert.deepEqual(kaiFilledKeys({ photos: [{}] }, ["photos"]), ["photos"]);
  assert.deepEqual(kaiFilledKeys({ quantity: 0 }, ["quantity"]), []);
  assert.deepEqual(kaiFilledKeys(null, ["quantity"]), []);
});

test("a change from the person names the fields it touches", () => {
  assert.deepEqual(changedKeys({ address: "12 Wilkinson Road", coordinates: null }), ["address", "coordinates"]);
  assert.deepEqual(changedKeys(null), []);
});
