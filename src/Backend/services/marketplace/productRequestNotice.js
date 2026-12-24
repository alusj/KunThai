// The seller's "a buyer wants this product" notice: pure rules, no app
// imports (unit-tested under Node). productRequestNoticeService.js shows it.

export const PRODUCT_REQUEST_NOTICE_TYPE = "urmall_product_request";
// A request was sent, closed or answered (detail.answer) on this phone.
export const PRODUCT_REQUESTS_CHANGED_EVENT = "urmall-product-requests-changed";
/** The seller screen that lists buyers' requests. */
export const PRODUCT_REQUESTS_TARGET = "urmall:business-requests";
// Set while that screen is open: its own list shows new requests.
export const PRODUCT_REQUESTS_CONTEXT = "urmall:product-requests-open";
const PUSH_ROUTE = "urmall:business:requests";
// A request is open for 7 days; an older notice has nothing left to answer.
const NOTICE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_WAITING = 3;

const text = (value) => (typeof value === "string" ? value.trim() : "");

export function isProductRequestNotice(row) {
  return text(row?.notification_type || row?.type) === PRODUCT_REQUEST_NOTICE_TYPE;
}

export function productRequestIds(row) {
  const data = row?.action_data || row?.actionData || {};
  return { requestId: text(data.requestId), businessId: text(data.businessId) };
}

export function productRequestContextKey(requestId) {
  return `product-request:${requestId}`;
}

// The push names the store and the request after the dashboard's own route
// ("urmall:business:requests:<store>:<request>"), so a KunThai installed
// before this still opens the dashboard with it. A push queued before the
// server sent ids is recognised by its kind; the screen then looks up the
// newest notice.
export function productRequestPushRoute(route, kind = "") {
  const value = text(route);
  return text(kind) === PRODUCT_REQUEST_NOTICE_TYPE && value === "urmall:business" ? PUSH_ROUTE : value;
}

/** -> { businessId, requestId } for a request push, else null. */
export function parseProductRequestRoute(route) {
  const value = text(route);
  if (value !== PUSH_ROUTE && !value.startsWith(`${PUSH_ROUTE}:`)) return null;
  const [, , , businessId = "", requestId = ""] = value.split(":");
  return { businessId, requestId };
}

// The notices still waiting for this seller, newest first: not opened, not
// closed, never seen in the notification list.
export function waitingProductRequestNotices(rows = [], now = Date.now()) {
  return rows
    .filter((row) => isProductRequestNotice(row)
      && row.status === "unread" && !row.seen_at && !row.dismissed_at
      && productRequestIds(row).requestId
      && now - new Date(row.created_at || 0).getTime() < NOTICE_MAX_AGE_MS)
    .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))
    .slice(0, MAX_WAITING);
}

// "A buyer wants iPhone 15" / "Phones · 3.2 km away · Lumley, Freetown".
// Without the request's details (they could not be loaded) the notice's own
// words are used.
export function productRequestNoticeText(row, request, t) {
  if (!text(request?.productName)) return { title: text(row?.title), body: text(row?.body), photoUrl: "" };
  return {
    title: t("productRequests.noticeTitle", { name: request.productName }),
    body: [
      text(request.category),
      request.distanceKm != null ? t("productRequests.kmAway", { km: request.distanceKm }) : "",
      text(request.areaLabel),
    ].filter(Boolean).join(" · "),
    photoUrl: text(request.photoUrl),
  };
}
