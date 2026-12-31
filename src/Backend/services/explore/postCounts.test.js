import assert from "node:assert/strict";
import test from "node:test";

import { forgetOwnReactions, noteOwnReaction, settleOwnReaction, withOwnReactions } from "./ownReactions.js";
import { keepCounted, rememberCounted, shownReactions, shownSaves } from "./postCounts.js";

test("the number holds the person's own reaction exactly once, whatever arrives first", () => {
  const before = { likes_count: 2, reactions: { like: 1, love: 1 }, my_reaction: "" };
  const after = { likes_count: 3, reactions: { like: 1, love: 1, fire: 1 }, my_reaction: "fire" };
  // Tapped Fire: right with the server's old answer and with its new one.
  for (const post of [before, after]) {
    assert.deepEqual(shownReactions(post, "fire"), { total: 3, counts: { like: 1, love: 1, fire: 1 } });
    assert.equal(shownReactions(post, "").total, 2);
  }
  // Another emoji moves one like, it does not add one.
  assert.deepEqual(shownReactions(after, "love"), { total: 3, counts: { like: 1, love: 2 } });
  assert.deepEqual(shownReactions({}, "fire"), { total: 1, counts: { fire: 1 } });
  assert.deepEqual(shownReactions(undefined), { total: 0, counts: {} });
  assert.equal(shownSaves({ saves_count: 4, my_save: false }, true), 5);
  assert.equal(shownSaves({ saves_count: 4, my_save: true }, true), 4);
  assert.equal(shownSaves({ saves_count: 4, my_save: true }, false), 3);
});

test("a post that was not counted follows the person's taps too", () => {
  const post = { likes_count: 5, saves_count: 1 };
  assert.equal(shownReactions(post, "like").total, 5);
  // They had liked it; the like comes off, goes on again, and changes.
  const tapped = rememberCounted(post, "like", "like");
  assert.deepEqual(["", "like", "fire"].map((mine) => shownReactions(tapped, mine).total), [4, 5, 5]);
  assert.equal(rememberCounted(tapped, "like", ""), tapped);
  assert.equal(shownSaves(rememberCounted(post, "save", false), true), 2);
  // A post still being sent has no numbers to lose.
  assert.deepEqual(keepCounted(post, { likes_count: 9 }), {});
  assert.deepEqual(keepCounted(undefined, { likes_count: 9 }), {});
});

test("a list of likes asked for before a tap does not undo it", () => {
  forgetOwnReactions();
  const remote = (askedAt) => ({ likes: ["a", "b"], saves: ["s"], reactions: { b: "love" }, askedAt });
  noteOwnReaction("like", "new", "fire");
  noteOwnReaction("like", "b", "");
  noteOwnReaction("save", "s", "");
  let shown = withOwnReactions(remote(9_000));
  assert.deepEqual([[...shown.likes], [...shown.saves], shown.reactions], [["a", "new"], [], { new: "fire" }]);
  // Saved at 5000: only what was asked for after that knows better.
  settleOwnReaction("like", "new", "fire", 5_000);
  settleOwnReaction("like", "b", "like", 5_000);
  shown = withOwnReactions(remote(4_000));
  assert.deepEqual([[...shown.likes], shown.reactions], [["a", "b", "new"], { new: "fire" }]);
  shown = withOwnReactions(remote(6_000));
  assert.deepEqual([[...shown.likes], shown.reactions], [["a", "b"], { b: "love" }]);
  forgetOwnReactions();
  assert.deepEqual([...withOwnReactions(undefined).likes], []);
});
