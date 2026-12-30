import assert from "node:assert/strict";
import test from "node:test";

import { createRequestScheduler, hurryLiveReads, requestPriority, setScreenInFront } from "./requestScheduler.js";

const API = "https://example.supabase.co";

function controlledFetch() {
  const started = [];
  const pending = new Map();
  const fetch = (input) => new Promise((resolve, reject) => {
    const url = typeof input === "string" ? input : input.url;
    started.push(url);
    pending.set(url, { resolve, reject });
  });
  return { fetch, started, finish: (url) => pending.get(url).resolve({ ok: true, url }) };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("only database requests wait; sign-in and files go straight through", async () => {
  const base = controlledFetch();
  const scheduled = createRequestScheduler(base.fetch, { maxInFlight: 1 });
  scheduled(`${API}/rest/v1/a`);
  scheduled(`${API}/auth/v1/user`);
  scheduled(`${API}/storage/v1/object/x`);
  await tick();
  assert.deepEqual([...base.started].sort(), [`${API}/auth/v1/user`, `${API}/rest/v1/a`, `${API}/storage/v1/object/x`]);
});

test("no more than the limit run at once, and the feed jumps the line", async () => {
  const base = controlledFetch();
  const scheduled = createRequestScheduler(base.fetch, { maxInFlight: 2 });
  const background = [1, 2, 3, 4].map((n) => scheduled(`${API}/rest/v1/platform_notifications?n=${n}`));
  const feed = scheduled(`${API}/rest/v1/rpc/get_recommended_feed_v2`, { method: "POST" });
  await tick();
  assert.equal(base.started.length, 2);
  base.finish(`${API}/rest/v1/platform_notifications?n=1`);
  await tick();
  assert.equal(base.started[2], `${API}/rest/v1/rpc/get_recommended_feed_v2`);
  base.finish(`${API}/rest/v1/rpc/get_recommended_feed_v2`);
  assert.equal((await feed).ok, true);
  for (let round = 0; round < 4; round += 1) {
    await tick();
    base.started.filter((url) => url.includes("platform_notifications")).forEach((url) => base.finish(url));
  }
  const results = await Promise.all(background);
  assert.equal(results.length, 4);
});

test("a failed request frees its place", async () => {
  let calls = 0;
  const scheduled = createRequestScheduler(async () => {
    calls += 1;
    if (calls === 1) throw new TypeError("Load failed");
    return { ok: true };
  }, { maxInFlight: 1 });
  await assert.rejects(scheduled(`${API}/rest/v1/a`), /Load failed/);
  assert.equal((await scheduled(`${API}/rest/v1/b`)).ok, true);
});

test("a request given up while waiting leaves the line", async () => {
  const base = controlledFetch();
  const scheduled = createRequestScheduler(base.fetch, { maxInFlight: 1 });
  scheduled(`${API}/rest/v1/first`);
  const controller = new AbortController();
  const waiting = scheduled(`${API}/rest/v1/second`, { signal: controller.signal });
  controller.abort();
  await assert.rejects(waiting, (error) => error.name === "AbortError");
  base.finish(`${API}/rest/v1/first`);
  await tick();
  assert.deepEqual(base.started, [`${API}/rest/v1/first`]);
});

test("on the seller dashboard its reads go first, even past ones already waiting", async () => {
  const base = controlledFetch();
  const scheduled = createRequestScheduler(base.fetch, { maxInFlight: 1 });
  scheduled(`${API}/rest/v1/platform_notifications?n=1`);
  scheduled(`${API}/rest/v1/explore_posts?select=*`);
  const products = `${API}/rest/v1/marketplace_products?select=*&business_id=eq.b1`;
  scheduled(products);
  try {
    setScreenInFront("seller");
    await tick();
    base.finish(`${API}/rest/v1/platform_notifications?n=1`);
    await tick();
    assert.equal(base.started[1], products);
    assert.equal(requestPriority(`${API}/rest/v1/marketplace_businesses?select=*&user_id=eq.u1`), "high");
    assert.equal(requestPriority(`${API}/rest/v1/explore_posts?select=*`), "normal");
    // The buyers' catalogue is not the seller's own.
    assert.equal(requestPriority(`${API}/rest/v1/marketplace_products?select=id&status=eq.active`), "normal");
    assert.equal(requestPriority(`${API}/rest/v1/marketplace_orders`, { method: "PATCH" }), "high");
  } finally {
    setScreenInFront("");
  }
  assert.equal(requestPriority(`${API}/rest/v1/explore_posts?select=*`), "high");
  assert.equal(requestPriority(products), "normal");
});

test("what counts as first", () => {
  assert.equal(requestPriority(`${API}/rest/v1/rpc/get_recommended_swip_v2`, { method: "POST" }), "high");
  assert.equal(requestPriority(`${API}/rest/v1/explore_posts?select=*`), "high");
  assert.equal(requestPriority(`${API}/rest/v1/explore_post_comments?select=post_id`), "high");
  assert.equal(requestPriority(`${API}/rest/v1/explore_follows?select=following_id`), "high");
  assert.equal(requestPriority(`${API}/rest/v1/explore_identity_connections?select=target_space_id`), "high");
  assert.equal(requestPriority(`${API}/rest/v1/explore_post_likes`, { method: "POST" }), "high");
  assert.equal(requestPriority(`${API}/rest/v1/marketplace_orders`, { method: "PATCH" }), "high");
  assert.equal(requestPriority(`${API}/rest/v1/rpc/mark_explore_messages_delivered`, { method: "POST" }), "normal");
  assert.equal(requestPriority(`${API}/rest/v1/user_notification_preferences?select=*`), "normal");
  assert.equal(requestPriority(`${API}/rest/v1/explore_posts_archive?select=*`), "normal");
});

test("the inbox read goes first only while something new is arriving", () => {
  const inbox = `${API}/rest/v1/rpc/list_explore_conversations`;
  assert.equal(requestPriority(inbox, { method: "POST" }), "normal");
  hurryLiveReads();
  assert.equal(requestPriority(inbox, { method: "POST" }), "high");
  assert.equal(requestPriority(`${API}/rest/v1/user_settings?select=*`), "normal");
  hurryLiveReads(-1);
  assert.equal(requestPriority(inbox, { method: "POST" }), "normal");
});

test("UrRide's live cards and their steps always go first", () => {
  const live = "status=in.%28pending_confirmation%2Crequested%2Caccepted%29";
  assert.equal(requestPriority(`${API}/rest/v1/transport_trips?select=*&passenger_id=eq.abc&${live}&order=created_at.desc`), "high");
  assert.equal(requestPriority(`${API}/rest/v1/transport_trips?select=*&fleet_id=eq.abc&${live}`), "high");
  assert.equal(requestPriority(`${API}/rest/v1/rpc/transport_my_parcels`, { method: "POST" }), "high");
  assert.equal(requestPriority(`${API}/rest/v1/rpc/transport_parcel_collect`, { method: "POST" }), "high");
  assert.equal(requestPriority(`${API}/rest/v1/rpc/accept_transport_broadcast_request`, { method: "POST" }), "high");
  assert.equal(requestPriority(`${API}/rest/v1/rpc/get_transport_trip_operator_contacts`, { method: "POST" }), "high");
  // Other UrRide reads keep their place.
  assert.equal(requestPriority(`${API}/rest/v1/transport_trips?select=id&fleet_id=eq.abc`), "normal");
  assert.equal(requestPriority(`${API}/rest/v1/transport_company_members?select=*`), "normal");
  assert.equal(requestPriority(`${API}/rest/v1/rpc/transport_available_operators_nearby`, { method: "POST" }), "normal");
});

test("what the front screen waits for goes first: own adverts in the feed, operators near you in UrRide", () => {
  const nearby = `${API}/rest/v1/rpc/transport_available_operators_nearby`;
  assert.equal(requestPriority(`${API}/rest/v1/explore_ad_campaigns?select=*`), "high");
  assert.equal(requestPriority(nearby, { method: "POST" }), "normal");
  setScreenInFront("transport");
  assert.equal(requestPriority(nearby, { method: "POST" }), "high");
  setScreenInFront("");
});
