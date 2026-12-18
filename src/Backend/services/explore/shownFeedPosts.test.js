import assert from "node:assert/strict";
import test from "node:test";

import {
  feedPostHeight,
  feedPostShownBefore,
  forgetShownFeedPosts,
  rememberFeedPostHeight,
  rememberFeedPostShown,
} from "./shownFeedPosts.js";

test("a post grows in the first time only", () => {
  forgetShownFeedPosts();
  assert.equal(feedPostShownBefore("p1"), false);
  rememberFeedPostShown("p1");
  // Explore built again (coming back from UrMall): no entrance this time.
  assert.equal(feedPostShownBefore("p1"), true);
  // A post the feed has not drawn before still grows in.
  assert.equal(feedPostShownBefore("p2"), false);
});

test("a post without an id is always new", () => {
  forgetShownFeedPosts();
  rememberFeedPostShown("");
  rememberFeedPostShown(null);
  assert.equal(feedPostShownBefore(""), false);
  assert.equal(feedPostShownBefore(undefined), false);
});

test("numeric and text ids are the same post", () => {
  forgetShownFeedPosts();
  rememberFeedPostShown(42);
  assert.equal(feedPostShownBefore("42"), true);
});

test("a post starts at the height it had last time", () => {
  forgetShownFeedPosts();
  assert.equal(feedPostHeight("p1"), 0);
  rememberFeedPostHeight("p1", 441.337);
  assert.equal(feedPostHeight("p1"), 441.34);
  // A later size replaces it (a comment opened, a photo loaded).
  rememberFeedPostHeight("p1", 520);
  assert.equal(feedPostHeight("p1"), 520);
  // A zero size (a post being removed) is not kept.
  rememberFeedPostHeight("p1", 0);
  assert.equal(feedPostHeight("p1"), 520);
  assert.equal(feedPostHeight(""), 0);
});
