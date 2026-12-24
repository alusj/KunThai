import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import {
  parseProductRequestRoute,
  productRequestNoticeText,
  productRequestPushRoute,
  waitingProductRequestNotices,
} from "./productRequestNotice.js";
import { urmallNotificationTarget } from "./urmallNotificationTarget.js";
import { pushTapRoute } from "../nativePushLogic.js";

const STORE = "11111111-1111-4111-8111-111111111111";
const REQUEST = "22222222-2222-4222-8222-222222222222";
const NOW = Date.parse("2026-12-24T10:00:00Z");
const MIGRATIONS = new URL("../../../../supabase/migrations/", import.meta.url);

const notice = (patch = {}) => ({
  id: "n1",
  notification_type: "urmall_product_request",
  status: "unread",
  title: "A buyer is looking for a product",
  body: "Someone is looking for iPhone 15 (Phones). Tap if you have it.",
  action_target: "urmall:business-requests",
  action_data: { requestId: REQUEST, businessId: STORE },
  created_at: "2026-12-24T09:00:00Z",
  ...patch,
});

test("Open on the seller's notice opens that request, not the dashboard they are on", () => {
  assert.deepEqual(urmallNotificationTarget({ actionTarget: "urmall:business-requests", actionData: { requestId: REQUEST, businessId: STORE } }), {
    screen: "business-requests",
    detail: { request: { requestId: REQUEST, businessId: STORE } },
  });
});

test("View on the buyer's 'a shop has it' notice opens their requests (it was taken for a product)", () => {
  const opens = urmallNotificationTarget({ actionTarget: `urmall:product-requests:${REQUEST}`, actionData: { requestId: REQUEST } });
  assert.deepEqual(opens, { screen: "product-requests", detail: { requestId: REQUEST } });
  assert.deepEqual(urmallNotificationTarget({ actionTarget: "urmall:product", actionData: { productId: "p1" } }), { productId: "p1" });
  assert.deepEqual(urmallNotificationTarget({ actionTarget: "urmall:store", actionData: { businessId: "b1" } }), { businessId: "b1" });
});

test("every UrMall address the server writes opens something", () => {
  const written = new Set();
  for (const file of readdirSync(MIGRATIONS)) {
    const sql = readFileSync(new URL(file, MIGRATIONS), "utf8");
    for (const [, target] of sql.matchAll(/'(urmall:[a-z-]+)[:']/g)) written.add(target);
  }
  assert.ok(written.has("urmall:business-requests") && written.has("urmall:product-requests"));
  const actionData = { productId: "p", businessId: "b", requestId: "r", jobId: "j", listingId: "l" };
  for (const target of written) {
    const opens = urmallNotificationTarget({ actionTarget: target, actionData });
    assert.ok(opens?.screen || opens?.productId || opens?.businessId, `${target} opens nothing`);
  }
});

test("a request push names its store and request, and an older one is known by its kind", () => {
  const route = `urmall:business:requests:${STORE}:${REQUEST}`;
  assert.equal(productRequestPushRoute(route, "urmall_product_request"), route);
  assert.equal(pushTapRoute(route).fallback, false, "installed versions accept it too: it starts with urmall:business");
  assert.deepEqual(parseProductRequestRoute(route), { businessId: STORE, requestId: REQUEST });
  assert.deepEqual(parseProductRequestRoute(productRequestPushRoute("urmall:business", "urmall_product_request")), { businessId: "", requestId: "" });
  assert.equal(productRequestPushRoute("urmall:business", "verification_approved"), "urmall:business");
  assert.equal(parseProductRequestRoute("urmall:business"), null);
  assert.equal(parseProductRequestRoute(`urmall:business-messages:${STORE}:b1`), null);
});

test("only requests the seller hasn't dealt with wait, newest first", () => {
  const rows = [
    notice({ id: "old", created_at: "2026-12-10T09:00:00Z" }),
    notice({ id: "read", status: "read" }),
    notice({ id: "closed-with-x", seen_at: "2026-12-24T09:10:00Z" }),
    notice({ id: "other", notification_type: "verification_approved" }),
    notice({ id: "a", created_at: "2026-12-24T08:00:00Z" }),
    notice({ id: "b", created_at: "2026-12-24T09:30:00Z" }),
  ];
  assert.deepEqual(waitingProductRequestNotices(rows, NOW).map((row) => row.id), ["b", "a"]);
});

test("the banner says what is wanted, where, and shows its photo", () => {
  const t = (key, vars) => `${key}(${Object.values(vars).join()})`;
  assert.deepEqual(
    productRequestNoticeText(notice(), { productName: "iPhone 15", category: "Phones", distanceKm: 3.2, areaLabel: "Lumley", photoUrl: "https://x/p.jpg" }, t),
    { title: "productRequests.noticeTitle(iPhone 15)", body: "Phones · productRequests.kmAway(3.2) · Lumley", photoUrl: "https://x/p.jpg" },
  );
  // The details could not be loaded: the notice's own words.
  assert.equal(productRequestNoticeText(notice(), null, t).title, "A buyer is looking for a product");
});
