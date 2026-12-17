// What an in-app banner for UrMall / UrRide activity says. The banner names
// the actual thing ("Aminata wants a ride", "Lumley → Congo Town") instead of
// "You have a new booking", so nobody has to open a tab to find out what
// happened. Anything without details falls back to the old generic line.
//
// `t` is the i18n lookup (key, vars) => string; kept as a parameter so this
// stays a plain, testable function.

// Placeholder labels the services put in when a field is missing.
const PLACEHOLDER = /^(pickup|destination|fare) pending$|^passenger$|^company operator$/i;

function clean(value) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text && !PLACEHOLDER.test(text) ? text : "";
}

function clip(text, max = 140) {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function route(item, t) {
  const from = clean(item?.raw?.pickup_label ?? item?.pickup);
  const to = clean(item?.raw?.destination_label ?? item?.destination);
  if (from && to) return t("activityBanners.route", { from, to });
  return from || to;
}

function bookingText(item, t) {
  const delivery = /delivery/i.test(String(item.tripType || item.requestType || item.mode || ""));
  const company = String(item.id || "").startsWith("company-booking-");
  const name = clean(item.passengerName || item.name);
  const operator = clean(item.operatorName);
  const title = company && operator
    ? t(name ? "activityBanners.companyBooking" : "activityBanners.companyBookingNoName", { name, operator })
    : name
      ? t(delivery ? "activityBanners.deliveryRequest" : "activityBanners.rideRequest", { name })
      : t(delivery ? "activityBanners.deliveryRequestNoName" : "activityBanners.rideRequestNoName");
  // Non-breaking spaces keep "Le 45" on one line.
  const fare = item.fareAmount ? clean(item.fare).replace(/ /g, "\u00a0") : "";
  const where = route(item, t);
  const body = [where, fare].filter(Boolean).join(" · ") || t("activityBanners.requestFallback");
  return { title, body };
}

function sellerOrderText(item, t) {
  const preview = clean(item.preview);
  return {
    title: t("activityBanners.sellerOrder"),
    body: preview ? clip(preview) : t("activityBanners.sellerOrderFallback"),
  };
}

function buyerOrderText(item, t) {
  const store = clean(item.sellerName);
  const preview = clean(item.preview);
  return {
    title: store ? t("activityBanners.buyerOrder", { store }) : t("activityBanners.buyerOrderNoStore"),
    body: preview ? t("activityBanners.buyerOrderBody", { items: clip(preview, 90) }) : t("activityBanners.buyerOrderFallback"),
  };
}

function messageText(item, t, buyerSide) {
  const name = clean(buyerSide ? item.sellerName : item.buyerName);
  const preview = clean(item.preview);
  return {
    title: name
      ? t("activityBanners.messageFrom", { name })
      : t(buyerSide ? "activityBanners.messageFromStore" : "activityBanners.messageFromBuyer"),
    body: preview ? clip(preview) : t("activityBanners.messageFallback"),
  };
}

function notificationText(item) {
  const title = clean(item.title);
  const body = clean(item.body ?? item.description ?? item.message);
  if (!title && !body) return null;
  return { title: title || body, body: title ? clip(body) : "" };
}

// page: "marketplace" | "transport"; source: "orders" | "messages" |
// "bookings" | "notifications". Returns { title, body } or null (use the
// generic text).
export function describeActivity({ page, source, item }, t) {
  if (!item) return null;
  const id = String(item.id || "");
  if (page === "transport" && source === "bookings") return bookingText(item, t);
  if (page === "marketplace" && source === "orders") {
    return id.startsWith("buyer-order:") ? buyerOrderText(item, t) : sellerOrderText(item, t);
  }
  if (page === "marketplace" && source === "messages") return messageText(item, t, id.startsWith("buyer-message:"));
  if (source === "notifications") return notificationText(item);
  return null;
}
