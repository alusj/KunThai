import assert from "node:assert/strict";
import test from "node:test";

import {
  ACTIVE_BUSINESS_HINT_KEY,
  SELLER_OVERVIEW_STORAGE_KEY,
  sellerDashboardShape,
  sellerSetupComplete,
  storedSellerDashboardShape,
} from "./sellerDashboardShape.js";

const shop = { business: { kind: "retail", name: "Alpha Store" }, health: { score: 60, missingItems: ["Logo"] } };
const restaurant = { business: { kind: "restaurant" }, health: { score: 100, missingItems: [] } };

function storageWith(values) {
  return { getItem: (key) => values[key] ?? null };
}

test("the loading outline follows the kind of shop and its setup card", () => {
  assert.deepEqual(sellerDashboardShape(shop), { kind: "retail", name: "Alpha Store", setupCard: true });
  assert.deepEqual(sellerDashboardShape(restaurant), { kind: "restaurant", name: "", setupCard: false });
  assert.deepEqual(sellerDashboardShape(null, "hotel"), { kind: "hotel", name: "", setupCard: false });
  assert.deepEqual(sellerDashboardShape(null), { kind: "retail", name: "", setupCard: false });
});

test("setup is complete at 100% or with nothing missing", () => {
  assert.equal(sellerSetupComplete({ score: 100, missingItems: ["x"] }), true);
  assert.equal(sellerSetupComplete({ score: 80, missingItems: [] }), true);
  assert.equal(sellerSetupComplete({ score: 80, missingItems: ["x"] }), false);
});

test("the first screen reads the shop that was open last", () => {
  const entries = [
    { businessId: "a", overview: shop, savedAt: 2 },
    { businessId: "b", overview: restaurant, savedAt: 1 },
  ];
  const stored = JSON.stringify({ entries });
  assert.equal(storedSellerDashboardShape(storageWith({ [SELLER_OVERVIEW_STORAGE_KEY]: stored, [ACTIVE_BUSINESS_HINT_KEY]: "b" })).kind, "restaurant");
  // No hint: the most recent one.
  assert.equal(storedSellerDashboardShape(storageWith({ [SELLER_OVERVIEW_STORAGE_KEY]: stored })).kind, "retail");
});

test("nothing kept, or something unreadable, still gives an outline", () => {
  assert.deepEqual(storedSellerDashboardShape(storageWith({})), { kind: "retail", name: "", setupCard: false });
  assert.deepEqual(storedSellerDashboardShape(storageWith({ [SELLER_OVERVIEW_STORAGE_KEY]: "{oops" })), { kind: "retail", name: "", setupCard: false });
  assert.deepEqual(storedSellerDashboardShape(null), { kind: "retail", name: "", setupCard: false });
});
