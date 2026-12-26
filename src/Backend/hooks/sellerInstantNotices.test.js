import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const business = "components/Marketplace/MarketplaceHeader/Business/";

test("the notification lists never show a loader", () => {
  const screens = [
    `${business}SellerNotices/SellerNotices.jsx`,
    "components/shared/notifications/NoticeCard.jsx",
    "components/transport/notices/DashboardNotices.jsx",
    "components/transport/header/NotificationButton.jsx",
    "components/Marketplace/MarketplaceHeader/BuyerNotifications.jsx",
  ];
  screens.forEach((path) => {
    assert.doesNotMatch(read(path), /animate-pulse|shimmer|Skeleton|\bloading\b|aria-busy/, path);
  });
});

test("the saved seller lists go with the account", () => {
  const registry = read("Backend/hooks/sellerMemoryRegistry.js");
  const guard = read("Backend/services/deviceAccountGuard.js");
  ["kunthai.sellerCustomerCare", "kunthai.sellerActivities", "kunthai.sellerAttention"].forEach((key) => {
    assert.ok(registry.includes(`"${key}"`), key);
    assert.ok(guard.includes(`"${key}"`), key);
  });
  assert.match(read("Backend/hooks/useSellerActivities.js"), /"kunthai\.sellerActivities"/);
  assert.match(read("Backend/hooks/useSellerAttention.js"), /"kunthai\.sellerAttention"/);
});

test("opening a chat is shown before the server answers", () => {
  const care = read(`${business}CustomerCare/CustomerCare.jsx`);
  const opened = care.slice(care.indexOf("function readConversation("));
  assert.ok(opened.indexOf("showSellerChatRead(") < opened.indexOf("markSellerConversationRead("));
  assert.doesNotMatch(care, /await reload/);
});
