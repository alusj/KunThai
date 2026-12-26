import { getCountryProfile } from "../../../data/globalCountryProfiles.js";

function currencyOf(item) {
  const currency = String(item?.currency || "").trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(currency)) return currency;
  return getCountryProfile(item?.country_iso || item?.countryCode || item?.country)?.currency.code || "";
}

// Resolve legacy rows before mapping the product, which may otherwise inherit
// the buyer's current country. Leave an unknown currency unlabelled.
export function orderCurrency(row) {
  return currencyOf(row) || currencyOf(row.marketplace_products) || currencyOf(row.marketplace_businesses);
}

export function formatOrderTotal(order) {
  const currency = order.currency ?? order.product?.currency;
  const locale = globalThis.document?.documentElement?.lang || undefined;
  const amount = Number(order.totalAmount);
  return currency && /^[A-Z]{3}$/.test(currency)
    ? amount.toLocaleString(locale, { style: "currency", currency })
    : amount.toLocaleString(locale);
}

export function cartTotals(items) {
  const totals = new Map();
  for (const item of items) {
    const currency = currencyOf(item.product);
    totals.set(currency, (totals.get(currency) || 0) + item.price * item.qty);
  }
  return Array.from(totals, ([currency, amount]) => ({ currency, amount }));
}

export function cartMatches(reviewed, current) {
  const before = new Map(reviewed.map((line) => [line.id, line]));
  return before.size === current.length && current.every((line) => {
    const item = before.get(line.id);
    return item && line.qty <= line.product?.stock && item.productId === line.productId && item.businessId === line.businessId
      && item.qty === line.qty && item.price === line.price && currencyOf(item.product) === currencyOf(line.product);
  });
}

export function buildCartOrders(items, common) {
  const groups = new Map();
  for (const item of items) {
    if (!groups.has(item.businessId)) groups.set(item.businessId, []);
    groups.get(item.businessId).push(item);
  }
  // The database prices a multi-product row against the seller's entire
  // cart. Use individual product rows for mixed currencies so the server
  // can still validate every price without summing different currencies.
  const batches = Array.from(groups.values()).flatMap(lines =>
    new Set(lines.map(line => currencyOf(line.product))).size > 1
      ? lines.map(line => [line])
      : [lines],
  );
  return batches.map((lines) => {
    // Each cart line has a random DB-generated UUID. Reuse the oldest one
    // as the order primary key so a lost response cannot create a duplicate.
    // Removing and re-adding products gives a genuinely new order a fresh ID.
    lines.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id));
    const first = lines[0];
    const { product } = first;
    return {
      ...common,
      id: first.id,
      business_id: first.businessId,
      product_id: lines.length === 1 ? first.productId : null,
      status: "pending",
      total_amount: lines.reduce((sum, item) => sum + item.price * item.qty, 0),
      item_count: lines.reduce((sum, item) => sum + item.qty, 0),
      preview: lines.map((item) => item.name + " x" + item.qty).join(", "),
      country: product.country || product.seller?.country || "",
      country_iso: product.countryCode || product.seller?.countryCode || "",
      currency: currencyOf(product),
    };
  });
}

// Older installations may lack just one optional field. Retry only an
// explicit missing-column error and preserve all other order information.
export async function insertWithOrderContext(payload, insert) {
  const optional = ["country", "country_iso", "currency", "delivery_latitude", "delivery_longitude"];
  const batch = Array.isArray(payload);
  let rows = batch ? payload : [payload];
  let response = await insert(payload);
  while (["PGRST204", "42703"].includes(response.error?.code)) {
    const message = String(response.error.message || "");
    const missing = optional.find(key => Object.hasOwn(rows[0], key)
      && (message.includes("'" + key + "'") || message.includes('"' + key + '"')));
    if (!missing) break;
    rows = rows.map(({ [missing]: _unused, ...rest }) => rest);
    response = await insert(batch ? rows : rows[0]);
  }
  return response;
}

function sameOrders(expected, saved) {
  if (!Array.isArray(saved) || expected.length !== saved.length) return false;
  const byId = new Map(saved.map((order) => [order.id, order]));
  return expected.every((order) => {
    const row = byId.get(order.id);
    return row && ["pending", "shipped", "completed"].includes(row.status)
      && row.buyer_id === order.buyer_id && row.business_id === order.business_id
      && row.product_id === order.product_id && row.preview === order.preview
      && row.item_count === order.item_count && row.delivery_location === order.delivery_location
      && (row.currency === undefined || row.currency === order.currency)
      && ["delivery_latitude", "delivery_longitude"].every(key =>
        row[key] === undefined || (row[key] ?? null) === (order[key] ?? null))
      && Math.round(Number(row.total_amount) * 100) === Math.round(order.total_amount * 100);
  });
}

// A single PostgREST insert for every seller. The database rolls back the
// whole statement on any refusal. Never retry a failed batch one row at a time.
export async function commitCartOrders(orders, { insert, read, clear }) {
  const { data, error } = await insert(orders);
  if (error && error.code !== "23505") throw new Error(error.message);
  const saved = error ? await read(orders.map((row) => row.id)) : data;
  if (error ? !sameOrders(orders, saved) : saved?.length !== orders.length) {
    throw Object.assign(new Error(), { code: "CART_ORDER_CONFLICT" });
  }
  try {
    await clear();
  } catch (cause) {
    throw Object.assign(new Error("", { cause }), { code: "CART_CLEANUP_FAILED" });
  }
  return saved;
}
