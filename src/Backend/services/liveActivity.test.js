import assert from "node:assert/strict";
import test from "node:test";

import { LIVE_CONNECTION_RESTORED_EVENT } from "../lib/liveConnection.js";
import { cachedQuery } from "../lib/queryCache.js";
import { hurryLiveReads, requestPriority } from "../lib/requestScheduler.js";

globalThis.window = new EventTarget();
globalThis.CustomEvent ??= class extends Event {
  constructor(name, { detail } = {}) { super(name); this.detail = detail; }
};
const { announceLiveActivity, liveAreaForRoute, onLiveActivity } = await import("./liveActivity.js");
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

test("a push route names its area", () => {
  assert.equal(liveAreaForRoute("orders"), "marketplace");
  assert.equal(liveAreaForRoute("urmall:business-messages:a:b"), "marketplace");
  assert.equal(liveAreaForRoute("urride:operator-dashboard"), "transport");
  assert.equal(liveAreaForRoute("conversation:a"), "");
  assert.equal(liveAreaForRoute(), "");
});

test("a burst is one count; the next waits its turn; other areas are quiet", async () => {
  let counts = 0;
  const stop = onLiveActivity("marketplace", () => { counts += 1; }, { settleMs: 5, minGapMs: 60 });
  announceLiveActivity("marketplace");
  announceLiveActivity("marketplace", "push");
  announceLiveActivity("transport");
  await wait(25);
  assert.equal(counts, 1);
  announceLiveActivity("marketplace");
  await wait(15);
  assert.equal(counts, 1);
  await wait(60);
  assert.equal(counts, 2);
  window.dispatchEvent(new CustomEvent(LIVE_CONNECTION_RESTORED_EVENT));
  await wait(80);
  assert.equal(counts, 3);
  stop();
  announceLiveActivity("marketplace");
  await wait(80);
  assert.equal(counts, 3);
});

test("a change is never counted from the saved answer, and its read goes first", async () => {
  const url = "https://example.supabase.co/rest/v1/marketplace_orders?select=*";
  hurryLiveReads(-1);
  assert.equal(requestPriority(url), "normal");
  await cachedQuery("buyer-orders|me", async () => ["old"]);
  announceLiveActivity("marketplace");
  assert.deepEqual(await cachedQuery("buyer-orders|me", async () => ["old", "new"]), ["old", "new"]);
  assert.equal(requestPriority(url), "high");
});
