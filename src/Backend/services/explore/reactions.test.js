import assert from "node:assert/strict";
import test from "node:test";

import { saveLike, selectLikes } from "./likeRows.js";
import {
  REACTIONS,
  forgetMyReactions,
  moveReaction,
  reactionKey,
  readMyReaction,
  replaceMyReactions,
  setMyReaction,
  topReactions,
  usedReactions,
} from "./reactions.js";
import { aimAt, fanLayout } from "../../../components/Explore/shared/reactions/fanLayout.js";

test("only the six reactions are accepted; a click event is not one", () => {
  assert.equal(REACTIONS.length, 6);
  assert.equal(reactionKey("love"), "love");
  for (const value of ["angry", "", null, { type: "click" }, true]) assert.equal(reactionKey(value), "");
});

test("a post's emojis follow each change, and each shows once", () => {
  let counts = moveReaction(undefined, "", "like");
  assert.deepEqual(counts, { like: 1 });
  assert.deepEqual(topReactions(counts), []);
  counts = moveReaction(counts, "like", "love");
  assert.deepEqual(counts, { love: 1 });
  assert.equal(moveReaction(counts, "love", "love"), counts);
  assert.deepEqual(moveReaction(counts, "love", ""), {});
  // The button wears the person's own emoji, or the thumb: never both places.
  const many = { like: 9, love: 1, fire: 4, funny: 4, respect: 1 };
  assert.deepEqual(topReactions(many), ["funny", "fire", "love"]);
  assert.deepEqual(topReactions(many, "like"), ["funny", "fire", "love"]);
  assert.deepEqual(topReactions(many, "fire"), ["like", "funny", "love"]);
  assert.deepEqual(topReactions({ well_done: 3 }, "well_done"), []);
  assert.deepEqual(usedReactions(many).map((item) => `${item.key} ${item.count}`), ["like 9", "funny 4", "fire 4", "love 1", "respect 1"]);
  assert.deepEqual(topReactions(undefined), []);
});

test("the person's own emojis are kept for every screen that shows the post", () => {
  forgetMyReactions();
  replaceMyReactions({ a: "love", b: "fire", c: "like", d: "angry" });
  assert.deepEqual(["a", "b", "c", "d"].map(readMyReaction), ["love", "fire", "like", "like"]);
  setMyReaction("a", "funny");
  assert.deepEqual(["a", "b"].map(readMyReaction), ["funny", "fire"]);
  replaceMyReactions({ a: "love" });
  assert.deepEqual(["a", "b"].map(readMyReaction), ["love", "like"]);
  forgetMyReactions();
  assert.equal(readMyReaction("a"), "like");
});

test("the emojis stay on the screen, apart from each other, and each can be aimed at", () => {
  const screens = { post: [64, 600, 390, 844], small: [52, 400, 320, 568], swip: [356, 470, 390, 844], sideways: [800, 60, 844, 390], rtl: [326, 600, 390, 844], edge: [20, 600, 390, 844], top: [64, 90, 390, 844] };
  for (const [name, [x, y, width, height]] of Object.entries(screens)) {
    const layout = fanLayout({ x, y, width, height, count: 6 });
    layout.items.forEach((item, index) => {
      assert.ok(x + item.x >= 23 && x + item.x <= width - 23, `${name} ${index} across`);
      assert.ok(y + item.y >= 23 && y + item.y <= height - 23, `${name} ${index} down`);
      assert.equal(aimAt(layout, item.x, item.y), index, `${name} ${index} on it`);
      assert.equal(aimAt(layout, item.x * 0.5, item.y * 0.5), index, `${name} ${index} towards it`);
      if (index) assert.ok(Math.hypot(item.x - layout.items[index - 1].x, item.y - layout.items[index - 1].y) >= 44, `${name} ${index} apart`);
    });
    assert.equal(aimAt(layout, 4, 4), -1);
    assert.equal(aimAt(layout, -layout.items[5].x, -layout.items[0].y), -1, `${name} behind`);
  }
});

test("a like changes its emoji in place, and works on a server without emojis", async () => {
  const calls = [];
  const update = async (extra) => { calls.push(["update", extra]); return { data: [{}], error: null }; };
  const rows = (data) => async (extra) => { calls.push(["insert", extra]); return { data, error: null }; };
  assert.equal((await saveLike("love", rows([{}]), update)).data.length, 1);
  assert.deepEqual(calls, [["insert", { reaction: "love" }]]);
  // Liked already: the same row gets the emoji, and it is not a new like.
  assert.deepEqual(await saveLike("fire", rows([]), update), { data: [], error: null });
  assert.deepEqual(calls.at(-1), ["update", { reaction: "fire" }]);

  const refused = { data: null, error: { code: "PGRST000", message: "offline" } };
  assert.equal(await selectLikes(async () => refused), refused);
  const asked = [];
  const old = async (columns) => { asked.push(columns); return columns.includes("reaction") ? { error: { message: "column explore_post_likes.reaction does not exist" } } : { data: [1], error: null }; };
  assert.deepEqual((await selectLikes(old)).data, [1]);
  await selectLikes(old);
  assert.deepEqual(asked, ["post_id,reaction", "post_id", "post_id"]);
  calls.length = 0;
  await saveLike("love", rows([{}]), update);
  assert.deepEqual(calls, [["insert", {}]]);
});
