import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { ACCOUNT_COPY_KEYS } from "../deviceAccountGuard.js";
import { KEPT_CONNECTIONS_KEY, KEPT_CONNECTIONS_MAX, keepConnections, readKeptConnections } from "./keptConnections.js";

function phone() {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
const people = (count) => Array.from({ length: count }, (_, index) => ({ id: `profile:${index}`, name: `Person ${index}` }));

test("a list is there again after the app was closed, with its full count", () => {
  const storage = phone();
  keepConnections(storage, "me", "discover", people(140));
  keepConnections(storage, "me", "followers", people(2));
  const discover = readKeptConnections(storage, "me", "discover");
  assert.equal(discover.items.length, KEPT_CONNECTIONS_MAX);
  assert.equal(discover.total, 140);
  assert.equal(readKeptConnections(storage, "me", "followers").items.length, 2);
  assert.equal(readKeptConnections(storage, "me", "mycircle"), null);
});

test("another account never sees it, and it goes when another account signs in", () => {
  const storage = phone();
  keepConnections(storage, "me", "mycircle", people(3));
  assert.equal(readKeptConnections(storage, "someone-else", "mycircle"), null);
  assert.equal(readKeptConnections(storage, "", "mycircle"), null);
  keepConnections(storage, "someone-else", "followers", people(1));
  assert.equal(readKeptConnections(storage, "me", "mycircle"), null);
  assert.ok(ACCOUNT_COPY_KEYS.includes(KEPT_CONNECTIONS_KEY));
});

test("a damaged copy or a full phone is not a problem", () => {
  assert.equal(readKeptConnections({ getItem: () => "{oops" }, "me", "discover"), null);
  assert.equal(readKeptConnections({ getItem: () => { throw new Error("blocked"); } }, "me", "discover"), null);
  keepConnections({ getItem: () => null, setItem: () => { throw new Error("full"); } }, "me", "discover", people(1));
});

test("the lists read the same directory once, all at the same time", () => {
  const service = readFileSync(new URL("../exploreService.js", import.meta.url), "utf8");
  const hook = readFileSync(new URL("../../hooks/useExploreConnections.js", import.meta.url), "utf8");
  assert.match(service, /function readConnectionSources[\s\S]*Promise\.all\(\[/);
  assert.match(service, /const sources = await readConnectionSources\(currentUserId\)/);
  // A kept copy is never taken for a fresh one, or the live list would not load.
  assert.match(hook, /savedAt: 0/);
});
