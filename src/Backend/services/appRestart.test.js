import assert from "node:assert/strict";
import test from "node:test";

import { AUTO_RESTART_GAP_MS, claimAutoRestart, restartAddress } from "./appRestart.js";

function memoryStore() {
  const data = new Map();
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)) };
}

test("a restart opens KunThai fresh, without the screens that were open", () => {
  assert.equal(restartAddress("/"), "/?ktFresh=1");
  assert.equal(restartAddress("/post/123"), "/?ktFresh=1");
});

test("the admin console and public pages reload where they are", () => {
  for (const path of ["/admin", "/admin/users", "/privacy", "/track/abc", "/support/"]) assert.equal(restartAddress(path), "");
  assert.equal(restartAddress("/administrator"), "/?ktFresh=1");
});

test("a crash restarts by itself once, never in a loop", () => {
  const store = memoryStore();
  const now = 1_800_000_000_000;
  assert.equal(claimAutoRestart({ now, store }), true);
  assert.equal(claimAutoRestart({ now: now + 5_000, store }), false);
  assert.equal(claimAutoRestart({ now: now + AUTO_RESTART_GAP_MS + 1, store }), true);
});

test("no automatic restart when it could not be remembered, or on the admin console", () => {
  const now = 1_800_000_000_000;
  assert.equal(claimAutoRestart({ now, store: null }), false);
  assert.equal(claimAutoRestart({ now, store: { getItem: () => null, setItem: () => { throw new Error("full"); } } }), false);
  assert.equal(claimAutoRestart({ now, store: { getItem: () => null, setItem: () => {} } }), false);
  assert.equal(claimAutoRestart({ now, pathname: "/admin", store: memoryStore() }), false);
});
