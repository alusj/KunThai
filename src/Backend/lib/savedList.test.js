import assert from "node:assert/strict";
import test from "node:test";

import { createSavedList } from "./savedList.js";

function setup(saved) {
  const data = new Map(saved ? [["list", JSON.stringify(saved)]] : []);
  const state = { owner: "shop-1", answers: [], reads: 0 };
  const list = createSavedList({
    storageKey: "list",
    storage: { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) },
    ownerId: () => state.owner,
    memory: { businessId: "", items: null, loadedAt: 0 },
    fetchItems: () => {
      state.reads += 1;
      return new Promise((resolve, reject) => state.answers.push({ resolve, reject }));
    },
  });
  return { list, state, saved: () => JSON.parse(data.get("list") || "null") };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("the list saved on this phone is there before anything is read", () => {
  const { list, state } = setup({ businessId: "shop-1", items: [{ id: "a" }] });
  assert.deepEqual(list.peek(), [{ id: "a" }]);
  assert.equal(state.reads, 0);
});

test("another business's saved list is never shown", () => {
  const { list } = setup({ businessId: "shop-2", items: [{ id: "a" }] });
  assert.equal(list.peek(), null);
});

test("a fresh copy replaces it quietly and is saved; a failed read keeps it", async () => {
  const { list, state, saved } = setup({ businessId: "shop-1", items: [{ id: "a" }] });
  const shown = [];
  list.subscribe((items) => shown.push(items));
  const first = list.load();
  await settle();
  state.answers[0].resolve([{ id: "b" }, { id: "a" }]);
  await first;
  assert.equal(shown.length, 1);
  assert.deepEqual(saved(), { businessId: "shop-1", items: [{ id: "b" }, { id: "a" }] });
  const second = list.load();
  await settle();
  state.answers[1].reject(new Error("offline"));
  await assert.rejects(second);
  assert.equal(list.peek().length, 2);
});

test("an answer for the business that was open before is dropped", async () => {
  const { list, state, saved } = setup();
  const load = list.load();
  await settle();
  state.owner = "shop-2";
  state.answers[0].resolve([{ id: "a" }]);
  await load;
  assert.equal(list.peek(), null);
  assert.equal(saved(), null);
});

test("a copy that is new enough is not read again", async () => {
  const { list, state } = setup();
  list.set([{ id: "a" }]);
  await list.load({ maxAgeMs: 5000 });
  assert.equal(state.reads, 0);
});
