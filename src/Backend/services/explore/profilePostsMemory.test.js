import test from "node:test";
import assert from "node:assert/strict";

import {
  PROFILE_POSTS_MEMORY_TTL_MS,
  clearProfilePostsMemory,
  readProfilePostsMemory,
  removePostFromProfilePostsMemory,
  writeProfilePostsMemory,
} from "./profilePostsMemory.js";

test("a profile's last page is remembered, then forgotten after the time limit", () => {
  clearProfilePostsMemory();
  writeProfilePostsMemory("profile:u1:feed", { posts: [{ id: "p1" }], hasMore: true, nextOffset: 12 }, 1000);
  const entry = readProfilePostsMemory("profile:u1:feed", 2000);
  assert.deepEqual(entry.posts, [{ id: "p1" }]);
  assert.equal(entry.hasMore, true);
  assert.equal(entry.nextOffset, 12);
  assert.equal(readProfilePostsMemory("profile:u1:feed", 1000 + PROFILE_POSTS_MEMORY_TTL_MS + 1), null);
  assert.equal(readProfilePostsMemory("profile:u1:feed", 2000), null);
});

test("a deleted post leaves every remembered list", () => {
  clearProfilePostsMemory();
  writeProfilePostsMemory("a", { posts: [{ id: "p1" }, { id: "p2" }], total: 2 });
  writeProfilePostsMemory("b", { posts: [{ id: "p2" }] });
  removePostFromProfilePostsMemory("p2");
  assert.deepEqual(readProfilePostsMemory("a").posts, [{ id: "p1" }]);
  assert.equal(readProfilePostsMemory("a").total, 1);
  assert.deepEqual(readProfilePostsMemory("b").posts, []);
});

test("signing out or switching account clears everything", () => {
  writeProfilePostsMemory("a", { posts: [{ id: "p1" }] });
  clearProfilePostsMemory();
  assert.equal(readProfilePostsMemory("a"), null);
});

test("only the most recently opened profiles are kept", () => {
  clearProfilePostsMemory();
  for (let index = 0; index < 45; index += 1) writeProfilePostsMemory(`k${index}`, { posts: [] });
  assert.equal(readProfilePostsMemory("k0"), null);
  assert.ok(readProfilePostsMemory("k44"));
});
