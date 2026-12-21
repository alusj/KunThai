import assert from "node:assert/strict";
import test from "node:test";

import { createSharedReads, sharedReadKey } from "./sharedReads.js";

const API = "https://example.supabase.co";
const AUTH = { apikey: "anon", Authorization: "Bearer user-a" };

function countingFetch() {
  const calls = [];
  const fetch = (input, init = {}) => {
    calls.push({ input, init });
    return new Promise((resolve) => {
      setTimeout(() => resolve(new Response(JSON.stringify({ n: calls.length }), { status: 200 })), 5);
    });
  };
  return { fetch, calls };
}

test("two identical reads at the same moment send one request and both get the answer", async () => {
  const base = countingFetch();
  const shared = createSharedReads(base.fetch);
  const url = `${API}/rest/v1/transport_operators?select=*&user_id=eq.1`;
  const [a, b] = await Promise.all([
    shared(url, { method: "GET", headers: AUTH }),
    shared(url, { method: "GET", headers: { ...AUTH } }),
  ]);
  assert.equal(base.calls.length, 1);
  assert.deepEqual(await a.json(), { n: 1 });
  assert.deepEqual(await b.json(), { n: 1 });
  assert.equal(shared.inFlightCount(), 0);
});

test("a read sent after the first answered goes to the server again", async () => {
  const base = countingFetch();
  const shared = createSharedReads(base.fetch);
  const url = `${API}/rest/v1/platform_notifications?select=*`;
  await (await shared(url, { headers: AUTH })).json();
  const second = await (await shared(url, { headers: AUTH })).json();
  assert.equal(base.calls.length, 2);
  assert.deepEqual(second, { n: 2 });
});

test("writes, RPCs, other users, aborts and non-database requests are never shared", () => {
  const url = `${API}/rest/v1/marketplace_orders?select=*`;
  assert.equal(sharedReadKey(url, { method: "PATCH", headers: AUTH }), "");
  assert.equal(sharedReadKey(`${API}/rest/v1/rpc/list_things`, { method: "POST", headers: AUTH, body: "{}" }), "");
  assert.equal(sharedReadKey(`${API}/auth/v1/user`, { headers: AUTH }), "");
  assert.equal(sharedReadKey(`${API}/storage/v1/object/x`, { headers: AUTH }), "");
  assert.equal(sharedReadKey(url, { headers: AUTH, signal: new AbortController().signal }), "");
  assert.notEqual(
    sharedReadKey(url, { headers: AUTH }),
    sharedReadKey(url, { headers: { ...AUTH, Authorization: "Bearer user-b" } }),
  );
  assert.notEqual(
    sharedReadKey(url, { method: "HEAD", headers: { ...AUTH, Prefer: "count=exact" } }),
    sharedReadKey(url, { method: "GET", headers: AUTH }),
  );
});

test("a failed shared read fails for every caller, and the next read tries again", async () => {
  let attempt = 0;
  const shared = createSharedReads(() => {
    attempt += 1;
    return attempt === 1 ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve(new Response("[]"));
  });
  const url = `${API}/rest/v1/explore_posts?select=*`;
  const results = await Promise.allSettled([shared(url, { headers: AUTH }), shared(url, { headers: AUTH })]);
  assert.deepEqual(results.map((result) => result.status), ["rejected", "rejected"]);
  assert.equal(attempt, 1);
  assert.equal(await (await shared(url, { headers: AUTH })).text(), "[]");
  assert.equal(attempt, 2);
});

test("headers given as a Headers object are read too", () => {
  const url = `${API}/rest/v1/explore_profiles?select=*`;
  const fromObject = sharedReadKey(url, { headers: { Authorization: "Bearer x", apikey: "anon" } });
  const fromHeaders = sharedReadKey(url, { headers: new Headers({ Authorization: "Bearer x", apikey: "anon" }) });
  assert.equal(fromObject, fromHeaders);
});
