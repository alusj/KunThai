import assert from "node:assert/strict";
import test from "node:test";

import { describeActivity } from "./activityBannerText.js";
import { ACTIVITY_BANNERS } from "../../i18n/activityBanners.js";

// English lookup with {var} filling, like the app's t().
const t = (key, vars = {}) => String(ACTIVITY_BANNERS.en[key.replace("activityBanners.", "")] || key)
  .replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? "");

test("an operator's ride request names the passenger, the route and the fare", () => {
  const text = describeActivity({
    page: "transport",
    source: "bookings",
    item: { id: "operator-waiting-1", name: "Aminata", tripType: "ride", pickup: "Lumley", destination: "Congo Town", fare: "Le 45", fareAmount: 45, raw: { pickup_label: "Lumley", destination_label: "Congo Town" } },
  }, t);
  assert.deepEqual(text, { title: "Aminata wants a ride", body: "Lumley → Congo Town · Le\u00a045" });
});

test("a delivery request with missing details never shows the placeholder labels", () => {
  const text = describeActivity({
    page: "transport",
    source: "bookings",
    item: { id: "operator-waiting-2", name: "Passenger", tripType: "delivery", pickup: "Pickup pending", destination: "Destination pending", fare: "Fare pending" },
  }, t);
  assert.deepEqual(text, { title: "New delivery request", body: "Open it to accept or decline." });
});

test("a Fleet HQ booking names the passenger and the company operator", () => {
  const text = describeActivity({
    page: "transport",
    source: "bookings",
    item: { id: "company-booking-9", passengerName: "Musa", operatorName: "Ibrahim", pickup: "Wilberforce", destination: "Aberdeen" },
  }, t);
  assert.deepEqual(text, { title: "Musa booked Ibrahim", body: "Wilberforce → Aberdeen" });
});

test("UrMall: a seller's order and a buyer's message say what they are", () => {
  assert.deepEqual(
    describeActivity({ page: "marketplace", source: "orders", item: { id: "seller-order:1", preview: "Ankara dress x2" } }, t),
    { title: "New order", body: "Ankara dress x2" },
  );
  assert.deepEqual(
    describeActivity({ page: "marketplace", source: "messages", item: { id: "seller-message:b:1", buyerName: "Fatmata", preview: "Is it still available?" } }, t),
    { title: "Message from Fatmata", body: "Is it still available?" },
  );
  assert.deepEqual(
    describeActivity({ page: "marketplace", source: "messages", item: { id: "buyer-message:x:1", sellerName: "Kamara Fashion", preview: "Yes, size M." } }, t),
    { title: "Message from Kamara Fashion", body: "Yes, size M." },
  );
  assert.deepEqual(
    describeActivity({ page: "marketplace", source: "orders", item: { id: "buyer-order:5", sellerName: "Kamara Fashion", preview: "Ankara dress x1" } }, t),
    { title: "Your order with Kamara Fashion", body: "Ankara dress x1 is waiting for the seller to confirm." },
  );
});

test("a notification shows its own title and text, and nothing when it has none", () => {
  assert.deepEqual(
    describeActivity({ page: "transport", source: "notifications", item: { id: "passenger-alert-1", title: "Your operator has arrived", body: "Musa is waiting at Lumley Junction." } }, t),
    { title: "Your operator has arrived", body: "Musa is waiting at Lumley Junction." },
  );
  assert.deepEqual(
    describeActivity({ page: "marketplace", source: "notifications", item: { id: "seller-alert:1", title: "Store profile incomplete", description: "Finish the remaining setup details." } }, t),
    { title: "Store profile incomplete", body: "Finish the remaining setup details." },
  );
  assert.equal(describeActivity({ page: "marketplace", source: "notifications", item: { id: "seller-order-x" } }, t), null);
});
