import assert from "node:assert/strict";
import test from "node:test";

import {
  SEEN_ALERT_MIN,
  operatorGrowthReasons,
  sellerGrowthReasons,
  sumReach,
} from "./growthReasons.js";

const byId = (result, id) => result.reasons.find((item) => item.id === id);

const goodProduct = {
  id: "p1",
  name: "Red sneakers",
  price: 500,
  stock: 4,
  status: "active",
  views: 12,
  photoCount: 4,
  descriptionLength: 120,
  category: "Shoes",
  buyersMessaged: 2,
};

test("a product seen 30+ times with no buyer message becomes the headline", () => {
  const result = sellerGrowthReasons({
    verificationStatus: "verified",
    products: [
      goodProduct,
      { ...goodProduct, id: "p2", name: "Blue bag", views: SEEN_ALERT_MIN, buyersMessaged: 0, photoCount: 1 },
      { ...goodProduct, id: "p3", name: "Old hat", views: 80, buyersMessaged: 0, status: "draft" },
    ],
  });
  assert.deepEqual(result.focus, { productId: "p2", name: "Blue bag", views: SEEN_ALERT_MIN });
  // Product reasons are about the headline product, not the catalogue.
  assert.equal(byId(result, "photos").state, "fix");
  assert.deepEqual(byId(result, "photos").action, { id: "addPhotos", productId: "p2" });
  assert.equal(byId(result, "photos").text.vars.name, "Blue bag");
});

test("no headline below the threshold or once a buyer has messaged", () => {
  const result = sellerGrowthReasons({
    products: [{ ...goodProduct, views: SEEN_ALERT_MIN - 1, buyersMessaged: 0 }, { ...goodProduct, id: "p9", views: 400 }],
  });
  assert.equal(result.focus, null);
});

test("verification has three states, and only 'fix' gets a button", () => {
  assert.equal(byId(sellerGrowthReasons({ verificationStatus: "recommended" }), "verification").state, "done");
  const pending = byId(sellerGrowthReasons({ verificationStatus: "pending" }), "verification");
  assert.equal(pending.state, "pending");
  assert.equal(pending.action, null);
  const missing = byId(sellerGrowthReasons({ verificationStatus: "not_verified" }), "verification");
  assert.deepEqual(missing.action, { id: "verify" });
});

test("price shows only with five comparable listings, and fixes when 20% above the middle", () => {
  const base = { products: [{ ...goodProduct, price: 700 }] };
  assert.equal(byId(sellerGrowthReasons({ ...base, priceContext: { p1: { median: 500, count: 4 } } }), "price"), undefined);
  assert.equal(byId(sellerGrowthReasons({ ...base, priceContext: { p1: { median: 500, count: 5 } } }), "price").state, "fix");
  assert.equal(byId(sellerGrowthReasons({ ...base, priceContext: { p1: { median: 600, count: 9 } } }), "price").state, "done");
  // A discount is the price buyers see.
  const discounted = sellerGrowthReasons({ products: [{ ...goodProduct, price: 700, discountPrice: 550 }], priceContext: { p1: { median: 500, count: 9 } } });
  assert.equal(byId(discounted, "price").state, "done");
});

test("unknown server figures are left out, not guessed", () => {
  const result = sellerGrowthReasons({ products: [goodProduct] });
  for (const id of ["price", "areaBuyers", "setup", "replies"]) assert.equal(byId(result, id), undefined, id);
});

test("replies, rating, setup, area and promotion follow their figures", () => {
  const result = sellerGrowthReasons({
    products: [goodProduct],
    unreadBuyerMessages: 2,
    rating: 3.2,
    reviewCount: 5,
    readinessScore: 80,
    areaUsers: 40,
    areaName: "Kabwata",
    activePromotions: 0,
  });
  assert.equal(byId(result, "replies").text.key, "growthTips.reasons.replies.unread");
  assert.deepEqual(byId(result, "rating").action, { id: "readReviews" });
  assert.deepEqual(byId(result, "setup").action, { id: "completeSetup" });
  assert.equal(byId(result, "areaBuyers").text.vars.area, "Kabwata");
  assert.equal(byId(result, "promotion").action.id, "promote");
  assert.equal(result.allDone, false);

  const slow = sellerGrowthReasons({ averageReplyMinutes: 95 });
  assert.equal(byId(slow, "replies").text.vars.minutes, 95);
  const none = sellerGrowthReasons({ reviewCount: 0 });
  assert.deepEqual(byId(none, "rating").action, { id: "shareStore" });
});

test("a store with everything in place is all done", () => {
  const result = sellerGrowthReasons({
    verificationStatus: "verified",
    products: [goodProduct],
    priceContext: { p1: { median: 500, count: 8 } },
    averageReplyMinutes: 12,
    rating: 4.6,
    reviewCount: 9,
    readinessScore: 100,
    areaUsers: 900,
    activePromotions: 1,
  });
  assert.equal(result.fixes, 0);
  assert.equal(result.allDone, true);
});

test("operator: 30 passengers saw you and nobody booked raises the alert", () => {
  const seen = operatorGrowthReasons({ isActive: true, reach: { seen: 30, opened: 9, booked: 0, missed: 0 } });
  assert.equal(seen.seenNotBooked, true);
  assert.equal(operatorGrowthReasons({ reach: { seen: 29, booked: 0 } }).seenNotBooked, false);
  assert.equal(operatorGrowthReasons({ reach: { seen: 64, booked: 1 } }).seenNotBooked, false);
  assert.equal(operatorGrowthReasons({}).seenNotBooked, false);
});

test("operator reasons cover the full list with their buttons", () => {
  const result = operatorGrowthReasons({
    isActive: false,
    verificationStatus: "not_verified",
    fare: { pricePerKm: 15, medianPerKm: 10, count: 6 },
    reach: { seen: 4, opened: 2, booked: 0, missed: 3 },
    pushEnabled: false,
    photoCount: 0,
    setupScore: 75,
    rating: 0,
    reviewCount: 0,
    areaRequests: 2,
    areaName: "Kabwata",
  });
  const actions = Object.fromEntries(result.reasons.map((item) => [item.id, item.action?.id]));
  assert.deepEqual(actions, {
    online: "goOnline",
    verification: "verify",
    fares: "editFares",
    requests: "requestAlerts",
    vehiclePhotos: "addPhotos",
    profile: "completeProfile",
    rating: "shareProfile",
    areaPassengers: "changeArea",
  });
  assert.equal(byId(result, "requests").text.vars.n, 3);
});

test("missed requests with alerts already on point to working hours", () => {
  const result = operatorGrowthReasons({ isActive: true, pushEnabled: true, reach: { seen: 40, booked: 2, missed: 1 } });
  assert.equal(byId(result, "requests").action.id, "setHours");
  assert.equal(byId(operatorGrowthReasons({ pushEnabled: true }), "requests").state, "done");
  assert.equal(byId(operatorGrowthReasons({}), "requests"), undefined);
});

test("a quiet area shows from few requests, or few passengers seeing an online operator", () => {
  assert.equal(byId(operatorGrowthReasons({ areaRequests: 3 }), "areaPassengers").state, "fix");
  assert.equal(byId(operatorGrowthReasons({ areaRequests: 30 }), "areaPassengers").state, "done");
  assert.equal(byId(operatorGrowthReasons({ isActive: true, reach: { seen: 2 } }), "areaPassengers").state, "fix");
  // Offline and unseen says nothing about the area.
  assert.equal(byId(operatorGrowthReasons({ isActive: false, reach: { seen: 2 } }), "areaPassengers"), undefined);
});

test("companies get vehicle and request reasons but no online or alert reasons", () => {
  const result = operatorGrowthReasons({
    company: { vehiclesWithoutOperator: 2, waitingRequests: 1 },
    verificationStatus: "verified",
    pushEnabled: false,
  });
  assert.equal(byId(result, "online"), undefined);
  assert.equal(byId(result, "requests"), undefined);
  assert.equal(byId(result, "rating"), undefined);
  assert.deepEqual(byId(result, "vehiclesIdle").action, { id: "assignOperator" });
  assert.equal(byId(result, "vehiclesIdle").text.vars.n, 2);
  assert.deepEqual(byId(result, "waitingRequests").action, { id: "openRequests" });
});

test("company figures the viewer cannot see are left out", () => {
  const result = operatorGrowthReasons({ company: { vehiclesWithoutOperator: 0, waitingRequests: null } });
  assert.equal(byId(result, "vehiclesIdle").state, "done");
  assert.equal(byId(result, "waitingRequests"), undefined);
});

test("sumReach adds a company's vehicles together", () => {
  assert.equal(sumReach([]), null);
  assert.deepEqual(sumReach([{ seen: 10, opened: 2, booked: 1, missed: 0 }, { seen: 25, opened: 3, booked: 0, missed: 2 }]), {
    seen: 35, opened: 5, booked: 1, missed: 2,
  });
});
