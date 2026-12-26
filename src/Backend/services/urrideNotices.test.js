import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  buildCompanyNotices,
  buildOperatorNotices,
  companyActivityKind,
  operatorAlertKind,
  passengerNoticeKind,
  urrideNoticeListOpened,
  urrideNoticeMayInterrupt,
} from "./urrideNotices.js";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const TRIP = "aaaaaaaa-0000-4000-8000-000000000001";

const alerts = [
  { id: "1", type: "passenger_waiting", title: "New booking request", actionTarget: TRIP, status: "read", createdAt: "2026-12-26T08:00:00Z" },
  { id: "2", type: "review", title: "New passenger review", actionTarget: `review:${TRIP}`, status: "unread", createdAt: "2026-12-26T10:00:00Z" },
];
const news = [
  { id: "n1", title: "Your plan ends soon", status: "unread", seen_at: null, created_at: "2026-12-26T09:00:00Z" },
  { id: "n2", title: "Looked at on another phone", status: "unread", seen_at: "2026-12-26T07:30:00Z", created_at: "2026-12-26T07:00:00Z" },
];

test("an operator's alerts and KunThai's news are one list, the newest first", () => {
  const list = buildOperatorNotices({ alerts, campaigns: news });
  assert.deepEqual(list.map((notice) => notice.id), ["operator-alert-2", "operator-platform-n1", "operator-alert-1", "operator-platform-n2"]);
  assert.deepEqual(list.map((notice) => notice.unread), [true, true, false, false]);
  assert.deepEqual(buildOperatorNotices(), []);
});

test("a notice knows the trip it is about, written either way", () => {
  const tripOf = (actionTarget) => buildOperatorNotices({ alerts: [{ id: "1", actionTarget }] })[0].tripId;
  assert.equal(tripOf(TRIP), TRIP);
  assert.equal(tripOf(`trip:${TRIP}`), TRIP);
  assert.equal(tripOf(`review:${TRIP}`), "");
  assert.equal(tripOf("online_hours"), "");
});

test("each alert the database writes has its own picture", () => {
  const kind = (title, type = "system", actionTarget = TRIP) => operatorAlertKind({ title, type, actionTarget });
  assert.equal(kind("New booking request", "passenger_waiting"), "request");
  assert.equal(kind("New delivery request", "passenger_request"), "delivery");
  assert.equal(kind("New passenger review", "review"), "review");
  assert.equal(kind("Aminata confirmed the ride start"), "started");
  assert.equal(kind("Aminata resumed the delivery"), "started");
  assert.equal(kind("Aminata paused the ride"), "paused");
  assert.equal(kind("Aminata ended the ride"), "completed");
  assert.equal(kind("Aminata cancelled the ride"), "cancelled");
  assert.equal(kind("Open request taken"), "cancelled");
  assert.equal(kind("Open request withdrawn"), "cancelled");
  assert.equal(kind("Pickup in 45 minutes"), "reminder");
  assert.equal(kind("Time to go: pickup in 20 minutes"), "reminder");
  assert.equal(kind("You're online now", "system", "online_hours"), "hours");
  assert.equal(kind("Something new"), "other");
});

test("a company update that was switched off is neither listed nor counted", () => {
  const activities = [
    { id: "a", activity_type: "trip_status_updated", metadata: { status: "paused" }, title: "Company trip updated", created_at: "2026-12-26T08:00:00Z" },
    { id: "b", activity_type: "operator_left_company", title: "Operator left the company", created_at: "2026-12-26T09:00:00Z" },
    { id: "c", activity_type: "registration", title: "Company registration submitted", created_at: "2026-12-26T10:00:00Z" },
  ];
  assert.deepEqual(buildCompanyNotices({ activities }).map((notice) => notice.id), ["company-activity-b", "company-activity-a"]);
  assert.deepEqual(buildCompanyNotices({ activities, preferences: { tripPaused: false } }).map((notice) => notice.id), ["company-activity-b"]);
});

test("news that is in both of the company's lists shows once", () => {
  const platform = [{ rawId: "n1", title: "Your plan ends soon", unread: true, created_at: "2026-12-26T09:00:00Z" }];
  assert.deepEqual(buildCompanyNotices({ platform, campaigns: news }).map((notice) => notice.id), ["company-platform-n1", "company-campaign-n2"]);
});

test("company and passenger notices have a picture too", () => {
  const trip = (status) => companyActivityKind({ activity_type: "trip_status_updated", metadata: { status } });
  assert.deepEqual(["accepted", "arrived", "start_requested", "in_progress", "completed", "withdrawn"].map(trip), ["accepted", "arrived", "started", "started", "completed", "cancelled"]);
  assert.equal(companyActivityKind({ activity_type: "trip_status_updated", metadata: "{\"status\":\"paused\"}" }), "paused");
  assert.equal(companyActivityKind({ activity_type: "operator_invite_accepted" }), "team");
  assert.equal(companyActivityKind({ activity_type: "operator_invite_rejected" }), "teamLeft");
  assert.equal(companyActivityKind({ activity_type: "vehicle_added" }), "vehicle");
  assert.equal(passengerNoticeKind({ type: "operator_arrived" }), "arrived");
  assert.equal(passengerNoticeKind({ type: "parcel_collected" }), "delivery");
  assert.equal(passengerNoticeKind({ type: "trip_status" }), "trip");
  assert.equal(passengerNoticeKind({ type: "campaign", sourceTable: "platform_notifications" }), "news");
});

test("only news from somebody else makes a sound, and nothing while the list is open", () => {
  const [review, , request] = buildOperatorNotices({ alerts, campaigns: news });
  assert.equal(urrideNoticeMayInterrupt(review), true);
  // The request itself rings.
  assert.equal(urrideNoticeMayInterrupt(request), false);
  const [mine] = buildCompanyNotices({ activities: [{ id: "a", activity_type: "vehicle_added", actor_user_id: "me", created_at: "2026-12-26T08:00:00Z" }] });
  assert.equal(urrideNoticeMayInterrupt(mine, "me"), false);
  assert.equal(urrideNoticeMayInterrupt(mine, "somebody else"), true);

  const close = urrideNoticeListOpened();
  assert.equal(urrideNoticeMayInterrupt(review), false);
  close();
  close();
  assert.equal(urrideNoticeMayInterrupt(review), true);
});

test("the bell, its list, the tab's number and the banners go by the same list", () => {
  const operator = read("components/transport/OperatorDashboardScreen.jsx");
  const company = read("components/transport/CompanyWorkspaceScreen.jsx");
  const header = read("components/services/transportHeaderService.js");
  assert.match(operator, /getUnseenNotificationCount\(alertSeenScope, operatorNotices,/);
  assert.match(operator, /<DashboardNotices[\s\S]{0,260}notices=\{operatorNotices\}/);
  assert.match(company, /getUnseenNotificationCount\(notificationSeenScope, companyNotices,/);
  assert.match(company, /<DashboardNotices[\s\S]{0,260}notices=\{companyNotices\}/);
  assert.match(header, /buildOperatorNotices\(/);
  assert.match(header, /buildCompanyNotices\([^)]*preferences/);
  assert.match(read("components/shared/CrossServiceActivityHost.jsx"), /urrideNoticeMayInterrupt\(item, userId\)/);
});

test("an operator has one place for alerts, not a second one on the dashboard", () => {
  const operator = read("components/transport/OperatorDashboardScreen.jsx");
  assert.doesNotMatch(operator, /OperatorAlertsContainer/);
  // UrMall and UrRide draw the same card.
  for (const list of ["components/Marketplace/MarketplaceHeader/Business/SellerNotices/SellerNotices.jsx", "components/transport/notices/DashboardNotices.jsx", "components/transport/header/NotificationButton.jsx"]) {
    assert.match(read(list), /<NoticeCard/, list);
    assert.match(read(list), /useNoticeList\(/, list);
  }
});
