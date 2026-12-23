import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { isPostAuthorFollowed, togglePostAuthorFollow, withFollow } from "./followState.js";

const personPost = { id: "p1", user_id: "u1" };
const spacePost = { id: "p2", user_id: "u1", space_id: "s1" };

test("a person and their Space are separate connections", () => {
  const person = withFollow(new Set(), "u1", true);
  assert.equal(isPostAuthorFollowed(person, personPost), true);
  assert.equal(isPostAuthorFollowed(person, spacePost), false);
  const space = withFollow(new Set(), "space:s1", true);
  assert.equal(isPostAuthorFollowed(space, spacePost), true);
  assert.equal(isPostAuthorFollowed(space, personPost), false);
  assert.equal(withFollow(person, "profile:u1", false).size, 0);
});

test("connecting from a post reports only what really changed", async () => {
  const asked = [];
  const run = (post, set, answer) => togglePostAuthorFollow(post, {
    followedUsers: set, connectedText: "Connected",
    toggleFollow: async (identity) => { asked.push(identity.key); return answer; },
  });
  assert.equal(await run(personPost, new Set(), true), "Connected");
  assert.equal(await run(spacePost, new Set(), true), "Connected");
  assert.deepEqual(asked, ["profile:u1", "space:s1"]);
  // Refused by the server, or a guest: never "Connection removed".
  assert.equal(await run(personPost, new Set(), false), "");
  assert.equal(await run(personPost, new Set(["u1"]), true), "");
  assert.equal(await run(personPost, new Set(["u1"]), false), "Connection removed");
});

test("every list of posts wires the Connect button", () => {
  const root = new URL("../../../components/Explore/", import.meta.url);
  for (const file of ["SocialMenu/profile/ProfilePostList.jsx", "SocialMenu/savedPosts/SavedPostsScreen.jsx", "ExploreTabs/urfeed/feed/FeedList.jsx"]) {
    const card = readFileSync(new URL(file, root), "utf8").split("<FeedPost")[1];
    assert.match(card, /followed=\{/, file);
    assert.match(card, /onFollow=\{/, file);
  }
  assert.match(readFileSync(new URL("SocialMenu/profile/ProfileScreen.jsx", root), "utf8"), /toggleFollow=\{toggleFollow\}/);
});
