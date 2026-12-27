// Google Play Billing for Visibility Credits (KunThai Android app).
//
// The app sends the purchase token Google Play gave it; the server asks the
// Google Play Developer API (purchases.products.get) what that token is, with
// a service account that has access to the app in Play Console. Nothing the
// app says about a purchase is trusted: the product, state and account all come
// from Google's answer. Nothing here logs a purchase token or a key.
import { createSign } from "node:crypto";

import { APPLE_CREDIT_PRODUCTS } from "./appleIap.js";
import { currencyExponent } from "./visibilityCreditPayments.js";

export const GOOGLE_PLAY_PACKAGE_NAME = "app.kunthai.mobile";

// The same four consumable packs, ids and prices as the App Store (Play
// Console in-app products). The server only trusts this table for how many
// credits a product is worth.
export const GOOGLE_PLAY_CREDIT_PRODUCTS = APPLE_CREDIT_PRODUCTS;

const ANDROID_PUBLISHER_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API_BASE = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ProductPurchase.purchaseState
const PURCHASED = 0;
const CANCELED = 1;
const PENDING = 2;

export class GooglePlayError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

// GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: the service account's JSON key, as is or
// base64-encoded (easier to paste into Vercel).
export function googlePlayServiceAccount(env = process.env) {
  const raw = String(env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON || "").trim();
  if (!raw) {
    const error = new Error("Google Play environment variables are incomplete.");
    error.missing = ["GOOGLE_PLAY_SERVICE_ACCOUNT_JSON"];
    throw error;
  }
  let account;
  try {
    account = JSON.parse(raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8"));
  } catch {
    account = null;
  }
  if (!account?.client_email || !account?.private_key) {
    const error = new Error("GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is not a service account key.");
    error.missing = ["GOOGLE_PLAY_SERVICE_ACCOUNT_JSON (client_email, private_key)"];
    throw error;
  }
  return { clientEmail: account.client_email, privateKey: account.private_key, tokenUri: account.token_uri || TOKEN_URL };
}

// Signed JWT for Google's OAuth "JWT bearer" grant (RFC 7523).
export function serviceAccountAssertion({ clientEmail, privateKey, tokenUri = TOKEN_URL }, now = Date.now()) {
  const issuedAt = Math.floor(now / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iss: clientEmail,
    scope: ANDROID_PUBLISHER_SCOPE,
    aud: tokenUri,
    iat: issuedAt,
    exp: issuedAt + 3600,
  })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(privateKey).toString("base64url");
  return `${unsigned}.${signature}`;
}

let cachedToken = null; // { value, expiresAt, clientEmail }

async function accessToken(account, fetchImpl) {
  if (cachedToken && cachedToken.clientEmail === account.clientEmail && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.value;
  }
  const response = await fetchImpl(account.tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: serviceAccountAssertion(account),
    }).toString(),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.access_token) {
    throw new Error(`Google OAuth refused the service account (${response.status}).`);
  }
  cachedToken = {
    value: body.access_token,
    expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000,
    clientEmail: account.clientEmail,
  };
  return cachedToken.value;
}

async function publisherRequest(path, { method = "GET", account, fetchImpl = fetch, signal } = {}) {
  const token = await accessToken(account, fetchImpl);
  return fetchImpl(`${API_BASE}/${GOOGLE_PLAY_PACKAGE_NAME}/${path}`, {
    method,
    ...(signal ? { signal } : {}),
    headers: { Authorization: `Bearer ${token}`, ...(method === "POST" ? { "Content-Type": "application/json" } : {}) },
    ...(method === "POST" ? { body: "{}" } : {}),
  });
}

function checkProductId(productId) {
  if (!Object.hasOwn(GOOGLE_PLAY_CREDIT_PRODUCTS, String(productId || ""))) {
    throw new GooglePlayError("unknown_product", "This credit pack is not available.");
  }
}

function checkToken(purchaseToken) {
  const token = String(purchaseToken || "");
  if (!token || token.length > 4096 || !/^[\w.:-]+$/.test(token)) {
    throw new GooglePlayError("invalid_purchase", "This Google Play purchase is not valid.");
  }
  return token;
}

// purchases.products.get -> ProductPurchase. Throws GooglePlayError for a token
// Google does not know (never valid), a plain Error for anything retryable.
export async function fetchProductPurchase({ productId, purchaseToken, account, fetchImpl = fetch }) {
  checkProductId(productId);
  const token = checkToken(purchaseToken);
  const response = await publisherRequest(
    `purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`,
    { account, fetchImpl },
  );
  if (response.status === 400 || response.status === 404 || response.status === 410) {
    throw new GooglePlayError("invalid_purchase", "This Google Play purchase is not valid.");
  }
  if (!response.ok) throw new Error(`Google Play Developer API answered ${response.status}.`);
  const purchase = await response.json();
  return { ...purchase, productId: purchase.productId || productId, purchaseToken: token };
}

// Google's own record of refunds, chargebacks and revocations: the Voided
// Purchases API (needs "View financial data"). A refunded consumable can still
// read "purchased" in purchases.products.get, or be unknown there, so a refund
// is confirmed here before credits are taken back. It keeps 30 days; the
// search starts a day before the notification (or 30 days back) and pages
// through. Throws a plain Error (retryable) when Google cannot answer.
const DAY_MS = 24 * 60 * 60 * 1000;
const VOIDED_MAX_PAGES = 20;

export async function isPurchaseVoided({ purchaseToken, account, sinceMillis = 0, fetchImpl = fetch, now = Date.now() }) {
  const token = checkToken(purchaseToken);
  const oldest = now - 30 * DAY_MS + 60_000;
  const since = Number(sinceMillis) > 0 ? Number(sinceMillis) - DAY_MS : oldest;
  const startTime = Math.max(oldest, Math.min(since, now));
  let pageToken = "";
  for (let page = 0; page < VOIDED_MAX_PAGES; page += 1) {
    // type 0: one-time products only (KunThai sells no subscriptions).
    const query = new URLSearchParams({ startTime: String(startTime), maxResults: "1000", type: "0" });
    if (pageToken) query.set("token", pageToken);
    const response = await publisherRequest(`purchases/voidedpurchases?${query}`, { account, fetchImpl });
    if (!response.ok) throw new Error(`Google Play Voided Purchases API answered ${response.status}.`);
    const body = await response.json();
    if ((body?.voidedPurchases || []).some((item) => item?.purchaseToken === token)) return true;
    pageToken = String(body?.tokenPagination?.nextPageToken || "");
    if (!pageToken) return false;
  }
  return false;
}

// Keeps Google from refunding the purchase after three days if the app never
// gets to consume it (uninstalled right after paying). Best effort.
export async function acknowledgeProductPurchase({ productId, purchaseToken, account, fetchImpl = fetch }) {
  const response = await publisherRequest(
    `purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`,
    { method: "POST", account, fetchImpl },
  );
  return response.ok;
}

// orders.get -> Order (Orders API; same "View financial data" permission as
// the Voided Purchases API). `total` is what the buyer paid, in their own
// currency, discounts and taxes included. Returns null when Google has no
// answer (no order id for a licence tester, permission missing, timeout):
// the purchase is still credited, only recorded at the USD list price.
export async function fetchOrder({ orderId, account, fetchImpl = fetch }) {
  const id = String(orderId || "").trim();
  if (!id || id.length > 200 || !/^[\w.:-]+$/.test(id)) return null;
  try {
    const response = await publisherRequest(`orders/${encodeURIComponent(id)}`, { account, fetchImpl, signal: AbortSignal.timeout(5000) });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

// google.type.Money { currencyCode, units, nanos } -> minor units, or 0.
export function moneyToMinor(money) {
  const currency = String(money?.currencyCode || "").toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) return { amountMinor: 0, currency };
  const units = Number(money?.units || 0);
  const nanos = Number(money?.nanos || 0);
  if (!Number.isFinite(units) || !Number.isFinite(nanos)) return { amountMinor: 0, currency };
  const exponent = currencyExponent(currency);
  const minor = units * 10 ** exponent + Math.round(nanos / 10 ** (9 - exponent));
  return { amountMinor: minor > 0 ? minor : 0, currency };
}

// The amount to record for a credit-worthy purchase: the order's total in the
// buyer's currency when Google gives one, else the USD list price.
export function purchaseAmount(order, product) {
  if (order && String(order.state || "") !== "CANCELED") {
    const { amountMinor, currency } = moneyToMinor(order.total);
    if (amountMinor > 0) return { amountMinor, currency, source: "store_price" };
  }
  return { amountMinor: product.usdMinor, currency: "USD", source: "list_price" };
}

// KunThai's rules for a ProductPurchase before credits are added.
export function checkCreditPurchase(purchase, { userId }) {
  const productId = String(purchase?.productId || "");
  const product = Object.hasOwn(GOOGLE_PLAY_CREDIT_PRODUCTS, productId) ? GOOGLE_PLAY_CREDIT_PRODUCTS[productId] : null;
  if (!product) throw new GooglePlayError("unknown_product", "This credit pack is not available.");
  const state = Number(purchase.purchaseState);
  if (state === CANCELED) throw new GooglePlayError("revoked", "This purchase was cancelled or refunded.", 409);
  if (state === PENDING) throw new GooglePlayError("pending", "This purchase is still waiting for payment.", 409);
  if (state !== PURCHASED) throw new GooglePlayError("invalid_purchase", "This Google Play purchase is not valid.");
  const account = String(purchase.obfuscatedExternalAccountId || "").toLowerCase();
  if (!UUID_RE.test(account) || account !== String(userId || "").toLowerCase()) {
    throw new GooglePlayError("wrong_account", "This purchase was made with another KunThai account.", 403);
  }
  if (!String(purchase.orderId || "").trim() && Number(purchase.purchaseType) !== 0) {
    // Only license-tester purchases may come without an order id.
    throw new GooglePlayError("invalid_purchase", "This Google Play purchase is not valid.");
  }
  const quantity = Math.max(1, Math.trunc(Number(purchase.quantity) || 1));
  return { ...product, credits: product.credits * quantity, usdMinor: product.usdMinor * quantity, quantity };
}

// "Test" for license testers (purchaseType 0), "Promo" for promo codes.
export function purchaseEnvironment(purchase) {
  const type = purchase?.purchaseType;
  if (type === 0 || type === "0") return "Test";
  if (type === 1 || type === "1") return "Promo";
  return "Production";
}
