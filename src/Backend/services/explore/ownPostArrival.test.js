import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { markOwnArrival, showFinishedOwnPost, stillWaitingFor, tabForPost } from "./ownPostArrival.js";
import { steadyOrder } from "./steadyOrder.js";

const ME = "me";
const now = Date.parse("2026-12-26T10:00:00Z");
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

function explore({ onScreen }) {
  const opened = [];
  return {
    opened,
    dispatchEvent(event) {
      if (!onScreen) return;
      event.detail.opened = true;
      opened.push([event.type, event.detail.tab, event.detail.postId, event.detail.source]);
    },
  };
}

test("a post the queue finishes while the person waits opens at once, like any post", () => {
  const win = explore({ onScreen: true });
  const cards = [];
  const record = { id: "r1", createdAt: now - 20_000 };
  assert.equal(showFinishedOwnPost(record, { id: "v", video_url: "x" }, { notify: (card) => cards.push(card), now, win }), true);
  assert.deepEqual(win.opened, [["explore-open-tab", "Swip", "v", "post-published"]]);
  assert.equal(cards[0].watch, false);
  showFinishedOwnPost(record, { id: "t", body: "hi" }, { now, win });
  assert.deepEqual(win.opened[1], ["explore-open-tab", "UrFeed", "t", "post-published"]);
});

test("finished long after, it does not take the place of what they look at: the card offers Watch", () => {
  const win = explore({ onScreen: true });
  const cards = [];
  const record = { id: "r1", createdAt: now - 60 * 60_000 };
  assert.equal(stillWaitingFor(record, now), false);
  assert.equal(showFinishedOwnPost(record, { id: "v", video_url: "x" }, { notify: (card) => cards.push(card), now, win }), false);
  assert.deepEqual(win.opened, []);
  assert.equal(cards[0].watch, true);
  assert.equal(cards[0].postId, "v");
});

test("the person's own post arrives at the top; anyone else's never moves what is being read", () => {
  const reading = [{ id: "a", user_id: "x" }, { id: "b", user_id: "x" }, { id: "c", user_id: "x" }];
  const shown = reading.map((post) => ({ id: post.id, clientId: "" }));
  const created_at = new Date(now - 1000).toISOString();
  const order = (post) => {
    const marked = markOwnArrival(post, reading, ME, now).post;
    return steadyOrder(shown, [marked, ...reading], new Set(["b"]), { ownFirst: true, now }).map((entry) => entry.id).join();
  };
  assert.equal(order({ id: "mine", user_id: ME, created_at }), "mine,a,b,c");
  assert.equal(order({ id: "theirs", user_id: "x", created_at }), "a,b,theirs,c");
});

test("a post still being sent from this phone is not shown twice", () => {
  const sending = [{ id: "local-feed-1", client_post_id: "k1" }];
  assert.equal(markOwnArrival({ id: "s", user_id: ME, client_post_id: "k1" }, sending, ME, now).sending, true);
  assert.equal(markOwnArrival({ id: "s", user_id: ME, client_post_id: "k2" }, sending, ME, now).sending, false);
  assert.equal(markOwnArrival({ id: "s", user_id: "x", client_post_id: "k1" }, sending, ME, now).sending, false);
});

test("a video goes to Swip, a boosted photo to UrFeed", () => {
  assert.equal(tabForPost({ video_url: "x" }), "Swip");
  assert.equal(tabForPost({ body: "x" }), "UrFeed");
  assert.equal(tabForPost({ post_type: "advert", video_url: "x", image_url: "y" }), "UrFeed");
});

test("a finished video no longer turns up among UrFeed's posts", () => {
  const hook = read("../../hooks/useExploreFeed.js");
  assert.match(hook, /const belongs = postBelongsInScope\(published, scope\) && isLocallyVisiblePost\(published\);/);
  assert.match(hook, /if \(!waiting && !belongs\) return current;/);
  assert.match(hook, /const own = markOwnArrival\(nextPost, current, feedMemoryUserId\);/);
});
