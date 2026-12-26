import assert from "node:assert/strict";
import test from "node:test";

import { placeOfClip, swipGlideMs, swipeMovesOn, swipeReleaseSpeed } from "./swipSlide.js";

test("the clip on screen is followed by its id when the list changes", () => {
  const list = ["a", "b", "c", "d"].map((id) => ({ id }));
  assert.equal(placeOfClip(list, { id: "c", index: 1 }), 2);
  // Deleted: the clip that took its place.
  assert.equal(placeOfClip(list, { id: "gone", index: 1 }), 1);
  assert.equal(placeOfClip(list, { id: "gone", index: 9 }), 3);
  assert.equal(placeOfClip([], { id: "", index: 0 }), 0);
  // Before Swip is opened it starts with the first clip of the list.
  assert.equal(placeOfClip(list, { id: "c", index: 0 }, false), 0);
});

test("the speed counts as the finger lifts", () => {
  const slowThenFlick = [{ y: 900, at: 0 }, { y: 880, at: 400 }, { y: 850, at: 420 }, { y: 800, at: 440 }];
  assert.ok(swipeReleaseSpeed(slowThenFlick, 445) < -1.5);
  assert.equal(swipeReleaseSpeed([{ y: 900, at: 0 }, { y: 700, at: 90 }], 600), 0);
});

test("a short quick flick moves on, a slow nudge goes back, a turn back stays", () => {
  assert.equal(swipeMovesOn({ dy: -40, speed: -0.8, height: 800 }), true);
  assert.equal(swipeMovesOn({ dy: -60, speed: 0, height: 800 }), false);
  assert.equal(swipeMovesOn({ dy: -200, speed: 0, height: 800 }), true);
  assert.equal(swipeMovesOn({ dy: -200, speed: 0.9, height: 800 }), false);
  assert.equal(swipeMovesOn({ dy: -10, speed: -2, height: 800 }), false);
});

test("a glide takes at most 180 ms, less when little is left", () => {
  assert.equal(swipGlideMs(800, 800), 180);
  assert.ok(swipGlideMs(-100, 800) < 145);
});
