// UrMall "Request a product" rules (no app imports; unit-tested under Node).
// The database enforces the same numbers (urmall_product_request_rules in
// supabase/migrations/20261221090000_urmall_product_requests.sql); these
// copies only shape what the app shows before it asks.

export const PRODUCT_REQUEST_RULES = Object.freeze({
  openDays: 7,
  maxOpen: 5,
  nameMin: 2,
  nameMax: 120,
  photoFolder: "product-requests",
});

// Database refusal codes -> productRequests.<key> messages.
const ERROR_KEYS = Object.freeze({
  KT_REQUEST_NAME: "errorName",
  KT_REQUEST_CATEGORY: "errorCategory",
  KT_REQUEST_PHONE: "errorPhone",
  KT_REQUEST_PHOTO: "errorPhoto",
  KT_REQUEST_LIMIT: "errorLimit",
  KT_REQUEST_CLOSED: "errorClosed",
  KT_REQUEST_MISSING: "errorClosed",
  KT_REQUEST_ANSWERED: "errorAnswered",
  KT_REQUEST_NOT_STAFF: "errorNotStaff",
  KT_REQUEST_SIGN_IN: "errorSignIn",
  KT_PEOPLE_ACCOUNT_UNCONFIRMED: "errorSignIn",
  KT_PEOPLE_ACCOUNT_BLOCKED: "errorBlocked",
});

export function productRequestErrorKey(error) {
  const text = `${error?.message || ""} ${error?.details || ""} ${error?.hint || ""}`;
  for (const [code, key] of Object.entries(ERROR_KEYS)) {
    if (text.includes(code)) return key;
  }
  return "";
}

// -> list of field names that need fixing ("name", "category", "phone").
export function validateProductRequestDraft(draft = {}, { phoneValid = true } = {}) {
  const found = [];
  const name = String(draft.name || "").trim();
  if (name.length < PRODUCT_REQUEST_RULES.nameMin || name.length > PRODUCT_REQUEST_RULES.nameMax) found.push("name");
  if (!String(draft.category || "").trim()) found.push("category");
  const phone = String(draft.phone || "").trim();
  if (!phone || !phoneValid || !/^\+?[0-9][0-9 ()-]{5,30}$/.test(phone)) found.push("phone");
  return found;
}

// Whole days left before a request closes (0 on its last day).
export function productRequestDaysLeft(expiresAt, now = Date.now()) {
  const end = new Date(expiresAt || 0).getTime();
  if (!Number.isFinite(end) || end <= now) return 0;
  return Math.floor((end - now) / 86_400_000);
}

// -> a productRequests key: "Last day", "1 day left", "{days} days left".
export function daysLeftKey(days) {
  if (days <= 0) return "lastDay";
  return days === 1 ? "oneDayLeft" : "daysLeft";
}

// A shop's list read again while it is on screen: every card keeps its place,
// so one just answered "I have it" still shows its number where it was tapped.
// New requests come on top; a fresh visit has the server's order.
export function keepRequestPlaces(next = [], shown = []) {
  const place = new Map(shown.map((row, index) => [row.id, index]));
  const known = next.filter((row) => place.has(row.id)).sort((a, b) => place.get(a.id) - place.get(b.id));
  const answeredHere = new Set(shown.filter((row) => row.answeredHere).map((row) => row.id));
  return [
    ...next.filter((row) => !place.has(row.id)),
    ...known.map((row) => (answeredHere.has(row.id) ? { ...row, answeredHere: true } : row)),
  ];
}

// "tel:" and WhatsApp links for a number as the buyer typed it.
export function phoneDigits(phone = "") {
  return String(phone || "").replace(/[^0-9]/g, "");
}

export function telLink(phone = "") {
  const digits = phoneDigits(phone);
  if (!digits) return "";
  return `tel:${String(phone).trim().startsWith("+") ? "+" : ""}${digits}`;
}

export function whatsappLink(phone = "", text = "") {
  const digits = phoneDigits(phone);
  if (!digits) return "";
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

// A product the buyer can't order right now: a stocked product with none
// left. Bookings (rooms, tables) and vertical listings keep their own flow.
export function productIsOutOfStock(product = {}, { isBooking = false } = {}) {
  if (isBooking || !product) return false;
  if (product.stock === null || product.stock === undefined || product.stock === "") return false;
  const stock = Number(product.stock);
  return Number.isFinite(stock) && stock <= 0;
}
