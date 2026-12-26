import assert from "node:assert/strict";
import test from "node:test";

import { createSteadyOrder, steadyOrder, withHeldPosts } from "./steadyOrder.js";

const posts = (...ids) => ids.map((id) => ({ id }));
const ids = (list) => list.map((post) => post.id).join(" ");
const shown = (...list) => list.map((id) => ({ id, clientId: "" }));

test("posts that arrive or are ranked again never move what is being read", () => {
  const order = steadyOrder(shown("a", "b", "c", "d"), posts("new", "c", "d", "a", "b", "more"), new Set(["b"]));
  assert.equal(ids(order), "a b new c d more");
});

test("nothing shown yet, or a new list asked for: as ranked", () => {
  assert.equal(ids(steadyOrder([], posts("b", "a"), new Set(["a"]))), "b a");
  const order = createSteadyOrder();
  order.commit(posts("a", "b"));
  order.note("a", true);
  assert.equal(ids(order.apply(posts("c", "b", "a"))), "a c b");
  order.reset();
  assert.equal(ids(order.apply(posts("c", "b", "a"))), "c b a");
});

test("a deleted or hidden post leaves; the others stay in order", () => {
  assert.equal(ids(steadyOrder(shown("a", "b", "c"), posts("c", "x", "a"), new Set(["c"]))), "a c x");
});

test("the person's own new post comes first in UrFeed, and keeps its place once sent", () => {
  const sending = { id: "local-feed-1", client_post_id: "k1" };
  const order = createSteadyOrder({ ownFirst: true });
  order.commit(posts("a", "b"));
  order.note("a", true);
  const withOwn = order.apply([sending, ...posts("a", "b")]);
  assert.equal(ids(withOwn), "local-feed-1 a b");
  order.commit(withOwn);
  assert.equal(ids(order.apply([...posts("b", "a"), { id: "srv", client_post_id: "k1" }])), "srv a b");
  // Not in Swip: there it would push the clip being watched along.
  assert.equal(ids(steadyOrder(shown("a", "b"), [sending, ...posts("a", "b")], new Set(["a"]))), "a local-feed-1 b");
});

test("on another screen the last place still counts", () => {
  const order = createSteadyOrder();
  order.commit(posts("a", "b", "c", "d"));
  ["a", "b", "c"].forEach((id) => order.note(id, true));
  ["a", "b", "c"].forEach((id) => order.note(id, false));
  assert.equal(ids(order.apply(posts("x", "d", "c", "b", "a"))), "a b c x d");
  assert.deepEqual([...order.heldIds()], ["a", "b", "c"]);
});

test("a fresh list keeps the posts on screen it no longer holds, ranked last", () => {
  const fresh = [{ id: "n", recommendation_score: 40 }, { id: "a", recommendation_score: 9 }];
  const current = [{ id: "a", recommendation_score: 90 }, { id: "b", recommendation_score: 80 }, { id: "c", recommendation_score: 70 }];
  const next = withHeldPosts(fresh, current, new Set(["a", "b"]));
  assert.equal(ids(next), "n a b");
  assert.equal(next[2].recommendation_score, 0);
  assert.equal(withHeldPosts(fresh, current, undefined), fresh);
});
