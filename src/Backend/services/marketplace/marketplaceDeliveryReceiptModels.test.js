import assert from "node:assert/strict";
import test from "node:test";

import { deliveryReceiptFeeds, isIncomingFrom, MAX_RECEIPT_BUSINESSES } from "./marketplaceDeliveryReceiptModels.js";

test("a buyer listens for sellers, a shop team also for buyers", () => {
  assert.deepEqual(deliveryReceiptFeeds("me"), [{ filter: "buyer_id=eq.me", from: "seller" }]);
  assert.deepEqual(deliveryReceiptFeeds("me", ["a", "b", "a", ""]), [
    { filter: "buyer_id=eq.me", from: "seller" },
    { filter: "business_id=in.(a,b)", from: "buyer" },
  ]);
  assert.deepEqual(deliveryReceiptFeeds("", ["a"]), []);
});

test("one live filter never holds more shops than it may", () => {
  const ids = Array.from({ length: 150 }, (_, index) => `b${index}`);
  const [, shops] = deliveryReceiptFeeds("me", ids);
  assert.equal(shops.filter.split(",").length, MAX_RECEIPT_BUSINESSES);
});

test("only the other side's messages are receipts", () => {
  assert.equal(isIncomingFrom({ sender_role: "seller" }, "seller"), true);
  assert.equal(isIncomingFrom({ sender_role: "buyer" }, "seller"), false);
  assert.equal(isIncomingFrom({}, "buyer"), true);
  assert.equal(isIncomingFrom(null, "seller"), false);
});
