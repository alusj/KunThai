import assert from "node:assert/strict";
import test from "node:test";

import { forgetUnsentReplies, keepUnsentReply, takeUnsentReply, UNSENT_REPLY_EVENT } from "./unsentReply.js";

const kept = new Map();
globalThis.localStorage = {
  getItem: (key) => kept.get(key) ?? null,
  setItem: (key, value) => kept.set(key, value),
  removeItem: (key) => kept.delete(key),
};
const said = [];
globalThis.window = { dispatchEvent: (event) => said.push(event.type) };

test("replies that could not be sent go back to their own chat, once", () => {
  keepUnsentReply("conversation:c1", " I'm outside ");
  keepUnsentReply("conversation:c1", "Blue car");
  keepUnsentReply("conversation:c2", "");
  keepUnsentReply("orders", undefined);
  assert.deepEqual(said, [UNSENT_REPLY_EVENT, UNSENT_REPLY_EVENT]);
  assert.equal(takeUnsentReply("conversation:c2"), "");
  assert.equal(takeUnsentReply("conversation:c1"), "I'm outside\nBlue car");
  assert.equal(takeUnsentReply("conversation:c1"), "");
  assert.equal(kept.size, 0);
});

test("signing out forgets them", () => {
  keepUnsentReply("urmall:messages:s1", "Is it still there?");
  forgetUnsentReplies();
  assert.equal(takeUnsentReply("urmall:messages:s1"), "");
});
