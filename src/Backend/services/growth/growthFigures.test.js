import assert from "node:assert/strict";
import test from "node:test";

import { fleetPhotoCount, normalizePriceContext, productPhotoCount, summarizeBuyerMessages } from "./growthFigures.js";

test("photos count the gallery and main image once each", () => {
  assert.equal(productPhotoCount({ image_urls: ["a", "b", "a", " "], main_image_url: "b" }), 2);
  assert.equal(productPhotoCount({ main_image_url: "c" }), 1);
  assert.equal(productPhotoCount({}), 0);
});

test("buyers are counted once per product, seller messages never", () => {
  const { buyersByProduct } = summarizeBuyerMessages([
    { product_id: "p1", buyer_id: "u1", sender_role: "buyer" },
    { product_id: "p1", buyer_id: "u1", sender_role: null },
    { product_id: "p1", buyer_id: "u2", sender_role: "buyer" },
    { product_id: "p2", buyer_id: "u1", sender_role: "seller" },
    { product_id: null, buyer_id: "u3", sender_role: "buyer" },
  ]);
  assert.deepEqual(buyersByProduct, { p1: 2 });
});

test("reply time: from a buyer's first waiting message to the seller's answer, last 30 days", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  const rows = [
    { buyer_id: "u1", sender_role: "buyer", created_at: "2026-12-08T10:00:00Z" },
    { buyer_id: "u1", sender_role: "buyer", created_at: "2026-12-08T10:05:00Z" },
    { buyer_id: "u1", sender_role: "seller", created_at: "2026-12-08T10:30:00Z" },
    { buyer_id: "u2", sender_role: "buyer", created_at: "2026-12-09T09:00:00Z" },
    { buyer_id: "u2", sender_role: "seller", created_at: "2026-12-09T09:10:00Z" },
    // Older than 30 days: left out.
    { buyer_id: "u3", sender_role: "buyer", created_at: "2026-10-01T09:00:00Z" },
    { buyer_id: "u3", sender_role: "seller", created_at: "2026-10-01T19:00:00Z" },
    // Still waiting: no reply to measure yet.
    { buyer_id: "u4", sender_role: "buyer", created_at: "2026-12-09T11:00:00Z" },
  ];
  assert.equal(summarizeBuyerMessages(rows, now).averageReplyMinutes, 20);
  assert.equal(summarizeBuyerMessages([], now).averageReplyMinutes, null);
});

test("price context keeps only usable middles", () => {
  assert.equal(normalizePriceContext(null), null);
  assert.deepEqual(normalizePriceContext({ a: { median: "450.5", count: 6 }, b: { median: null, count: 3 }, c: { median: 0, count: 9 } }), {
    a: { median: 450.5, count: 6 },
  });
});

test("vehicle photos count saved entries with a link, from an array or JSON text", () => {
  assert.equal(fleetPhotoCount([{ url: "a" }, { fileUrl: "b" }, { label: "Back" }, "c"]), 3);
  assert.equal(fleetPhotoCount('[{"url":"a"}]'), 1);
  assert.equal(fleetPhotoCount("not json"), 0);
  assert.equal(fleetPhotoCount(null), 0);
});
