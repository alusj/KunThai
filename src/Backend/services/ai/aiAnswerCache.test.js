import { test } from "node:test";
import assert from "node:assert/strict";
import { DEVICE_CACHE_LIMIT, DEVICE_CACHE_TTL_MS, answerKey, readDeviceAnswer, saveDeviceAnswer } from "./aiAnswerCache.js";

function memoryStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)) };
}

const explain = (id) => ({ task: "urmall.product_explain", surface: "urmall", input: { listing: { id } }, context: {} });

test("public answers are kept on the device and expire", () => {
  const storage = memoryStorage();
  const value = { ok: true, result: { summary: "A phone" } };
  assert.equal(readDeviceAnswer(explain("p1"), { storage }), null);
  saveDeviceAnswer(explain("p1"), value, { storage, now: 1000 });
  assert.deepEqual(readDeviceAnswer(explain("p1"), { storage, now: 2000 }), value);
  assert.equal(readDeviceAnswer(explain("p2"), { storage, now: 2000 }), null);
  assert.equal(readDeviceAnswer(explain("p1"), { storage, now: 1000 + DEVICE_CACHE_TTL_MS + 1 }), null);
});

test("personal or unlisted tasks are never kept", () => {
  const storage = memoryStorage();
  const reply = { task: "urmall.buyer_reply", input: { text: "hi" } };
  saveDeviceAnswer(reply, { ok: true }, { storage });
  assert.equal(readDeviceAnswer(reply, { storage }), null);
  const chat = { task: "assistant.chat", input: { message: "hi" } };
  saveDeviceAnswer(chat, { ok: true }, { storage });
  assert.equal(readDeviceAnswer(chat, { storage }), null);
});

test("the store keeps only the newest entries", () => {
  const storage = memoryStorage();
  for (let index = 0; index < DEVICE_CACHE_LIMIT + 5; index += 1) saveDeviceAnswer(explain(`p${index}`), { n: index }, { storage, now: 1000 + index });
  assert.equal(readDeviceAnswer(explain("p0"), { storage, now: 2000 }), null);
  assert.deepEqual(readDeviceAnswer(explain(`p${DEVICE_CACHE_LIMIT + 4}`), { storage, now: 2000 }), { n: DEVICE_CACHE_LIMIT + 4 });
  assert.notEqual(answerKey(explain("a")), answerKey(explain("b")));
});
