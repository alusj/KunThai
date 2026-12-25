import assert from "node:assert/strict";
import test from "node:test";

import { cachedQuery, invalidateCache } from "./queryCache.js";

function slowRead() {
  let finish;
  const promise = new Promise((resolve) => { finish = resolve; });
  return { read: () => promise, finish };
}

test("a fresh answer is reused, and read again after a change", async () => {
  let reads = 0;
  const read = async () => { reads += 1; return reads; };
  assert.equal(await cachedQuery("orders|a", read), 1);
  assert.equal(await cachedQuery("orders|a", read), 1);
  invalidateCache("orders");
  assert.equal(await cachedQuery("orders|a", read), 2);
});

test("a read that started before a change is neither shared nor kept", async () => {
  const before = slowRead();
  const old = cachedQuery("orders|b", before.read);
  await Promise.resolve();
  invalidateCache("orders");
  assert.equal(await cachedQuery("orders|b", async () => "with the new order"), "with the new order");
  before.finish("without it");
  assert.equal(await old, "without it");
  assert.equal(await cachedQuery("orders|b", async () => "not needed"), "with the new order");
});
