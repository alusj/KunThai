import test from "node:test";
import assert from "node:assert/strict";
import { feedPage, readNextFeedPage } from "./feedPagination.js";

test("paging consumes backend rows, independently of ads, privacy filters and pins", () => {
  const ranked = feedPage([{ id: "a" }, { id: "ad" }, { id: "pin" }], "ranked", 24, 24, 24);
  assert.deepEqual(ranked.next, { source: "ranked", offset: 48 });
  assert.deepEqual(feedPage([], "recent", 24, 24, 24).next, { source: "recent", offset: 48 });
  assert.deepEqual(feedPage([], "ranked", 24, 4, 24).next, { source: "recent", offset: 0 });
  assert.equal(feedPage([], "recent", 48, 4, 24).next, null);
});

test("continues through full filtered and duplicate pages until there is new content", async () => {
  const requests = [];
  const page = await readNextFeedPage({ source: "ranked", offset: 24 }, new Set(["old"]), async (cursor) => {
    requests.push(cursor);
    if (cursor.source === "ranked") return feedPage([{ id: "old" }], "ranked", 24, 2, 24);
    const posts = cursor.offset === 96 ? [{ id: "new" }] : [];
    return feedPage(posts, "recent", cursor.offset, posts.length ? 1 : 24, 24);
  }, () => true);
  assert.deepEqual(requests.map(({ offset }) => offset), [24, 0, 24, 48, 72, 96]);
  assert.deepEqual(page, { posts: [{ id: "new" }], next: null });
});

test("a refresh, account switch or unmount discards an outstanding page", async () => {
  let active = true;
  const result = await readNextFeedPage({ source: "recent", offset: 0 }, new Set(), async () => {
    active = false;
    return feedPage([{ id: "stale" }], "recent", 0, 24, 24);
  }, () => active);
  assert.equal(result, null);
});
