import assert from "node:assert/strict";
import test from "node:test";

import { forgetPeopleLists, keepPeopleList, peopleListKey, recallPeopleList } from "./peopleListCache.js";

function createStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  };
}

const FREETOWN = { latitude: 8.4844, longitude: -13.2344 };
const NEAR_FREETOWN = { latitude: 8.49, longitude: -13.24 };
const BO = { latitude: 7.9647, longitude: -11.7383 };

test("a kept list is found again on the next visit and after a restart", () => {
  const storage = createStorage();
  const key = peopleListKey("people", "sl", "", "");
  forgetPeopleLists();
  assert.equal(recallPeopleList(key, { storage }), null);

  keepPeopleList(key, [{ id: "a", imageUrl: "https://x/a.jpg" }], { storage, now: 1000 });
  assert.deepEqual(recallPeopleList(key, { storage }).rows, [{ id: "a", imageUrl: "https://x/a.jpg" }]);

  forgetPeopleLists(); // the app restarted
  const saved = recallPeopleList(key, { storage, now: 2000 });
  assert.deepEqual(saved.rows, [{ id: "a", imageUrl: "https://x/a.jpg" }]);
  assert.equal(saved.at, 1000);
});

test("inline pictures are not saved on the phone", () => {
  const storage = createStorage();
  const key = peopleListKey("people", "SL");
  keepPeopleList(key, [{ id: "a", imageUrl: "data:image/png;base64,AAAA", person: { avatarUrl: "blob:x" } }], { storage });
  forgetPeopleLists();
  assert.deepEqual(recallPeopleList(key, { storage }).rows, [{ id: "a", imageUrl: "", person: { avatarUrl: "" } }]);
});

test("services kept for one place are not shown somewhere else", () => {
  const storage = createStorage();
  const key = peopleListKey("services", "SL", "");
  forgetPeopleLists();
  keepPeopleList(key, [{ userId: "p1" }], { storage, place: FREETOWN });
  assert.ok(recallPeopleList(key, { storage, place: NEAR_FREETOWN }));
  assert.equal(recallPeopleList(key, { storage, place: BO }), null);
  forgetPeopleLists();
  assert.ok(recallPeopleList(key, { storage, place: NEAR_FREETOWN }));
  assert.equal(recallPeopleList(key, { storage, place: BO }), null);
});

test("old saved lists are dropped and only a few are kept", () => {
  const storage = createStorage();
  forgetPeopleLists();
  const day = 24 * 60 * 60 * 1000;
  keepPeopleList("old", [{ id: 1 }], { storage, now: 0 });
  forgetPeopleLists();
  assert.equal(recallPeopleList("old", { storage, now: 8 * day }), null);

  for (let index = 0; index < 9; index += 1) keepPeopleList(`k${index}`, [{ id: index }], { storage, now: day + index });
  forgetPeopleLists();
  assert.equal(recallPeopleList("k0", { storage, now: day + 10 }), null);
  assert.ok(recallPeopleList("k8", { storage, now: day + 10 }));
});

test("a phone without storage still keeps the list in memory", () => {
  forgetPeopleLists();
  keepPeopleList("mem", [{ id: 1 }], { storage: null });
  assert.deepEqual(recallPeopleList("mem", { storage: null }).rows, [{ id: 1 }]);
});
