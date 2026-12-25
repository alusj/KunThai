import assert from "node:assert/strict";
import test from "node:test";

import { createJoinedLoader } from "./joinedLoader.js";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup() {
  const reads = [];
  const load = createJoinedLoader(() => new Promise((resolve, reject) => reads.push({ resolve, reject })));
  return { load, reads };
}

test("everybody who asks during a read shares one more read after it", async () => {
  const { load, reads } = setup();
  const first = load();
  await settle();
  const later = [load(), load(), load()];
  await settle();
  assert.equal(reads.length, 1);
  reads[0].resolve("old");
  assert.equal(await first, "old");
  await settle();
  assert.equal(reads.length, 2);
  reads[1].resolve("new");
  assert.deepEqual(await Promise.all(later), ["new", "new", "new"]);
});

test("a failed read fails only for its own callers", async () => {
  const { load, reads } = setup();
  const first = load();
  await settle();
  const second = load();
  reads[0].reject(new Error("offline"));
  await assert.rejects(first);
  await settle();
  reads[1].resolve("ok");
  assert.equal(await second, "ok");
  const third = load();
  await settle();
  reads[2].resolve("again");
  assert.equal(await third, "again");
});
