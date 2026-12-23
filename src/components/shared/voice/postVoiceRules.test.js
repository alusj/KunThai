import assert from "node:assert/strict";
import test from "node:test";

import { canLockVoicePost, mayStartByItself, pickVoicePost, voicePostLeft } from "./postVoiceRules.js";

test("the padlock is for voice posts over 10 seconds", () => {
  assert.equal(canLockVoicePost(10), false);
  assert.equal(canLockVoicePost(11), true);
  assert.equal(canLockVoicePost(undefined), false);
});

test("nothing starts by itself after a pause, over a locked post, another sound or a recording", () => {
  assert.equal(mayStartByItself({}), true);
  for (const reason of ["locked", "quiet", "playing", "otherSound", "recording", "hidden"]) {
    assert.equal(mayStartByItself({ [reason]: true }), false, reason);
  }
});

test("the post nearest the middle starts, once it is properly on screen", () => {
  const near = { postId: "near", ratio: 1, autoplay: true, center: 420 };
  const far = { postId: "far", ratio: 1, autoplay: true, center: 90 };
  assert.equal(pickVoicePost([far, near], { middle: 400 }), near);
  assert.equal(pickVoicePost([far, near], { middle: 400, heard: new Set(["near"]) }), far);
  assert.equal(pickVoicePost([{ ...near, ratio: 0.5 }], { middle: 400 }), null);
  assert.equal(pickVoicePost([{ ...near, autoplay: false }], { middle: 400 }), null);
});

test("a post stops when it is scrolled away, not at the first pixel", () => {
  assert.equal(voicePostLeft([{ postId: "a", ratio: 0.4 }], "a"), false);
  assert.equal(voicePostLeft([{ postId: "a", ratio: 0.1 }], "a"), true);
  assert.equal(voicePostLeft([], "a"), true);
  // Drawn twice: still on screen in one place.
  assert.equal(voicePostLeft([{ postId: "a", ratio: 0 }, { postId: "a", ratio: 0.9 }], "a"), false);
});
