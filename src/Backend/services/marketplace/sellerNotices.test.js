import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  buildSellerNotices,
  noteOwnSellerActivity,
  sellerNoticeListOpened,
  sellerNoticeMayInterrupt,
} from "./sellerNotices.js";

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

const lists = {
  campaigns: [
    { id: "c1", title: "News", body: "From KunThai", status: "unread", created_at: "2026-12-20T10:00:00Z" },
    { id: "c2", title: "Old news", status: "read", created_at: "2026-12-26T09:00:00Z" },
  ],
  attention: [
    { id: "add-first-product", priority: "high", title: "Add your first product", createdAt: "2026-12-01T10:00:00Z" },
    { id: "profile-incomplete", priority: "medium", title: "Store profile incomplete" },
  ],
  activities: [
    { id: "a1", title: "Product paused", createdAt: "2026-12-26T10:00:00Z" },
    { id: "a2", title: "Product resumed", createdAt: "2026-12-26T10:01:00Z" },
    { id: "a3", title: "New product review", createdAt: "2026-12-24T10:00:00Z" },
  ],
};

test("news, tasks and store updates are one list, the newest first", () => {
  assert.deepEqual(buildSellerNotices(lists).map((notice) => notice.id), [
    "seller-activity:a2",
    "seller-activity:a1",
    "seller-campaign:c2",
    "seller-activity:a3",
    "seller-campaign:c1",
    "seller-alert:add-first-product",
  ]);
});

test("every notice counts, except news already read", () => {
  const counted = buildSellerNotices(lists).filter((notice) => notice.unread).map((notice) => notice.id);
  assert.equal(counted.length, 5);
  assert.ok(!counted.includes("seller-campaign:c2"));
});

test("a list that was not read is an empty one", () => {
  assert.deepEqual(buildSellerNotices({ campaigns: null, attention: null, activities: null }), []);
  assert.deepEqual(buildSellerNotices(), []);
});

test("what the seller did, and tips about products, never buzz", () => {
  const [resumed, paused, , review, news, task] = buildSellerNotices(lists);
  assert.equal(sellerNoticeMayInterrupt(paused), true);
  noteOwnSellerActivity("a1");
  noteOwnSellerActivity("a2");
  assert.equal(sellerNoticeMayInterrupt(paused), false);
  assert.equal(sellerNoticeMayInterrupt(resumed), false);
  assert.equal(sellerNoticeMayInterrupt(task), false);
  assert.equal(sellerNoticeMayInterrupt({ kind: "activity", source: { id: "product-signal:low-stock:1", synthetic: true } }), false);
  assert.equal(sellerNoticeMayInterrupt(review), true);
  assert.equal(sellerNoticeMayInterrupt(news), true);
});

test("nothing buzzes while the list itself is open", () => {
  const [, , , review] = buildSellerNotices(lists);
  const close = sellerNoticeListOpened();
  assert.equal(sellerNoticeMayInterrupt(review), false);
  close();
  close();
  assert.equal(sellerNoticeMayInterrupt(review), true);
});

test("the bell and the screen build the same list", () => {
  assert.match(read("Backend/services/marketplace/sellerHeaderService.js"), /buildSellerNotices\(/);
  assert.match(read("components/Marketplace/MarketplaceHeader/Business/SellerNotices/SellerNotices.jsx"), /buildSellerNotices\(/);
  assert.match(read("components/shared/CrossServiceActivityHost.jsx"), /sellerNoticeMayInterrupt/);
});

test("the list is read again only once the update is saved", () => {
  const service = read("Backend/services/marketplace/sellerProductService.js");
  const callers = service.split("logSellerActivity(").length - 1;
  assert.equal(callers, 4, "one definition and three uses");
  assert.doesNotMatch(service, /\}\)\.catch\(\(\) => \{\}\);\s+notifySellerNotificationsUpdated\(\);/);
});
