import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCartOrders,
  cartMatches,
  cartTotals,
  commitCartOrders,
  formatOrderTotal,
  orderCurrency,
  insertWithOrderContext,
} from "./cartCheckout.js";

function line(id, businessId, currency, price, qty = 1) {
  return {
    id, businessId, productId: "product-" + id, name: "Product " + id, price, qty,
    createdAt: "2026-11-01", product: { currency, stock: 5 },
  };
}

const usd = line("a", "shop", "USD", 10, 2);
const eur = line("b", "bakery", "EUR", 30);
const more = line("c", "shop", "USD", 5);
const cart = [usd, eur, more];
const build = (items) => buildCartOrders(items, { buyer_id: "buyer", delivery_location: "Pickup" });

test("totals and order rows never add unlike currencies, even within one store", () => {
  const items = [...cart, line("d", "shop", "EUR", 3)];
  assert.deepEqual(cartTotals(items), [{ currency: "USD", amount: 25 }, { currency: "EUR", amount: 33 }]);
  const orders = build(items);
  assert.equal(orders.length, 4);
  assert.deepEqual(orders.map((row) => [row.product_id, row.total_amount, row.currency]).sort(), [
    ["product-a",20,"USD"], ["product-b",30,"EUR"], ["product-c",5,"USD"], ["product-d",3,"EUR"],
  ]);
  const [singleCurrency] = build(cart);
  assert.equal(singleCurrency.product_id, null);
  assert.equal(singleCurrency.item_count, 3);
  assert.equal(singleCurrency.total_amount, 25);
});

test("cart order IDs survive a retry and a re-added product gets a new order", () => {
  assert.deepEqual(build(cart).sort(byId), build(cart.toReversed()).sort(byId));
  function byId(a, b) { return a.id.localeCompare(b.id); }
  assert.equal(build([{ ...more, createdAt: "2026-10-31" }, usd])[0].id, more.id);
  assert.notEqual(build([usd])[0].id, build([{ ...usd, id: "next-cart" }])[0].id);
});

test("checkout only proceeds with the reviewed lines, prices and currencies", () => {
  assert.equal(cartMatches(cart, cart.toReversed()), true);
  for (const changes of [{ id: "other" }, { qty: 3 }, { price: 11 }, { product: { currency: "EUR" } }]) {
    assert.equal(cartMatches(cart, [{ ...usd, ...changes }, eur, more]), false);
  }
  assert.equal(cartMatches(cart, [usd, more]), false);
  assert.equal(cartMatches(cart, [{...usd, product:{currency:"USD", stock:1}}, eur, more]), false);
  assert.equal(cartMatches(cart, [...cart, line("d", "other", "USD", 1)]), false);
});

test("history uses the recorded currency, then historical country or seller, never today's device country", () => {
  assert.equal(orderCurrency({ currency: "EUR", country_iso: "US" }), "EUR");
  assert.equal(orderCurrency({ country_iso: "NG" }), "NGN");
  assert.equal(orderCurrency({ marketplace_businesses: { country: "Ghana" } }), "GHS");
  assert.equal(orderCurrency({ marketplace_products: { currency: "CAD" } }), "CAD");
  assert.equal(orderCurrency({}), "");
  assert.equal(formatOrderTotal({ totalAmount: 110 }), "110");
  assert.match(formatOrderTotal({ totalAmount: 110, currency: "EUR" }), /€|EUR/);
});

test("one insert covers all sellers and a refusal never clears any line", async () => {
  let calls = 0;
  await assert.rejects(commitCartOrders(build(cart), {
    insert: async (batch) => {
      calls++;
      assert.equal(batch.length, 2);
      return { error: { message: "seller refused" } };
    },
    read: assert.fail,
    clear: assert.fail,
  }), /seller refused/);
  assert.equal(calls, 1);
});

test("a lost response or failed cleanup can be retried without repeating a seller order", async () => {
  let saved = [];
  let cleanups = 0;
  const actions = {
    insert: async (batch) => {
      if (saved.length) return { error: { code: "23505" } };
      saved = batch;
      throw new Error("connection dropped");
    },
    read: async () => saved,
    clear: async () => { if (!cleanups++) throw new Error("cart unavailable"); },
  };
  await assert.rejects(commitCartOrders(build(cart), actions), /connection dropped/);
  await assert.rejects(commitCartOrders(build(cart), actions), { code: "CART_CLEANUP_FAILED" });
  assert.deepEqual(await commitCartOrders(build(cart), actions), saved);
  assert.equal(saved.length, 2);
  assert.equal(cleanups, 2);
});

test("a unique conflict is never success unless every saved order matches", async () => {
  const orders = build(cart);
  const [first, second] = orders;
  for (const saved of [[], [first], ...[
    { buyer_id: "another" }, { business_id: "another" }, { preview: "different" },
    { total_amount: 300 }, { total_amount: first.total_amount - 0.01 }, { currency: "JPY" }, { delivery_location: "different" },
    { delivery_longitude: 3 }, { delivery_latitude: 0 },
    { item_count: 100 }, { product_id: "different" }, { status: "cancelled" },
  ].map((change) => [{ ...first, ...change }, second])]) {
    await assert.rejects(commitCartOrders(orders, {
      insert: async () => ({ error: { code: "23505" } }),
      read: async () => saved,
      clear: assert.fail,
    }), { code: "CART_ORDER_CONFLICT" });
  }
});

test("missing coordinate columns never strip supported currency or retry business errors", async () => {
  const orders = build(cart).map(order => ({...order, delivery_latitude: 7, delivery_longitude: 2}));
  const { data } = await insertWithOrderContext(orders, async rows => {
    for (const column of ["delivery_latitude", "delivery_longitude"]) {
      if (column in rows[0]) return {error:{code:"PGRST204", message: "Could not find the '" + column + "' column"}};
    }
    return { data: rows };
  });
  assert.deepEqual(data, build(cart));
  assert.equal(orders[0].delivery_latitude, 7);
  let calls = 0;
  const error = { code: "P0001", message: "Invalid 'currency' column value" };
  const response = await insertWithOrderContext(orders[0], async () => { calls++; return { error }; });
  assert.equal(response.error, error);
  assert.equal(calls, 1);
});
