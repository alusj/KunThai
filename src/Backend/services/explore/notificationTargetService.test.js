import assert from "node:assert/strict";
import test from "node:test";

import { getExplorePostTargetTab, getNotificationPostTarget } from "./notificationTargetService.js";

test("notification targets route regular and circle posts to UrFeed", () => {
  assert.equal(getExplorePostTargetTab({ post_type: "post", feed_scope: "feed" }), "UrFeed");
  assert.equal(getExplorePostTargetTab({ post_type: "post", feed_scope: "connections" }), "UrFeed");
});

test("notification targets route Swip posts by canonical post metadata", () => {
  assert.equal(getExplorePostTargetTab({ post_type: "video", feed_scope: "feed" }), "Swip");
  assert.equal(getExplorePostTargetTab({ post_type: "post", feed_scope: "swip" }), "Swip");
  assert.equal(getExplorePostTargetTab({ post_type: "post", category: "swip" }), "Swip");
});

test("notification routing does not rely on an incomplete notification media label", () => {
  assert.equal(getExplorePostTargetTab({ post_type: "video", media_type: "post" }), "Swip");
  assert.equal(getExplorePostTargetTab({ post_type: "post", media_type: "video" }), "UrFeed");
});


const POST = "11111111-1111-4111-8111-111111111111";
const COMMENT = "22222222-2222-4222-8222-222222222222";
const PERSON = "33333333-3333-4333-8333-333333333333";

test("a mention in a post or Swip opens it, not its comments", () => {
  assert.deepEqual(
    getNotificationPostTarget({ type: "mention", post_id: POST, media_type: "post", group_key: `mention:${POST}:post:${PERSON}` }),
    { postId: POST, tab: "UrFeed", openComments: false, commentId: "" },
  );
  assert.deepEqual(
    getNotificationPostTarget({ type: "mention", post_id: POST, media_type: "video post", group_key: `mention:${POST}:post:${PERSON}` }),
    { postId: POST, tab: "Swip", openComments: false, commentId: "" },
  );
});

test("a mention in a comment opens that comment", () => {
  assert.deepEqual(
    getNotificationPostTarget({ type: "mention", post_id: POST, media_type: "comment", group_key: `mention:${POST}:${COMMENT}:${PERSON}` }),
    { postId: POST, tab: "UrFeed", openComments: true, commentId: COMMENT },
  );
  // Older alerts without a group key still open the comments.
  assert.equal(getNotificationPostTarget({ type: "mention", post_id: POST, media_type: "comment" }).openComments, true);
});

test("comments and replies open the comments; likes do not", () => {
  assert.equal(getNotificationPostTarget({ type: "comment", post_id: POST }).openComments, true);
  assert.equal(getNotificationPostTarget({ type: "reply", post_id: POST }).openComments, true);
  assert.equal(getNotificationPostTarget({ type: "reaction", post_id: POST }).openComments, false);
  assert.equal(getNotificationPostTarget({ type: "follow" }), null);
});
