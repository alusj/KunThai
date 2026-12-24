import assert from "node:assert/strict";
import test from "node:test";

import { clampSlide, nextSlide, slideAfterSwipe, slideTransform, touchAxis } from "./slideCarouselModel.js";

test("slides move on by themselves and start again after the last one", () => {
  assert.equal(nextSlide(0, 2), 1);
  assert.equal(nextSlide(1, 2), 2);
  assert.equal(nextSlide(2, 2), 0);
});

test("a swipe moves one slide and stops at both ends", () => {
  assert.equal(slideAfterSwipe({ index: 0, dx: -60, maxIndex: 2 }), 1);
  assert.equal(slideAfterSwipe({ index: 1, dx: 60, maxIndex: 2 }), 0);
  assert.equal(slideAfterSwipe({ index: 2, dx: -60, maxIndex: 2 }), 2);
  assert.equal(slideAfterSwipe({ index: 0, dx: 60, maxIndex: 2 }), 0);
});

test("a small movement stays on the same slide", () => {
  assert.equal(slideAfterSwipe({ index: 1, dx: -20, maxIndex: 2 }), 1);
  assert.equal(slideAfterSwipe({ index: 1, dx: 20, maxIndex: 2 }), 1);
});

test("right-to-left languages swipe and shift the other way", () => {
  assert.equal(slideAfterSwipe({ index: 0, dx: 60, maxIndex: 2, rtl: true }), 1);
  assert.equal(slideAfterSwipe({ index: 1, dx: -60, maxIndex: 2, rtl: true }), 0);
  assert.equal(slideTransform({ index: 1, dragPx: 12 }), "translate3d(calc(-100% + 12px), 0, 0)");
  assert.equal(slideTransform({ index: 1, dragPx: 12, rtl: true }), "translate3d(calc(100% + 12px), 0, 0)");
});

test("scrolling the page past the slides is not read as a swipe", () => {
  assert.equal(touchAxis(3, 4), "");
  assert.equal(touchAxis(5, 30), "y");
  assert.equal(touchAxis(-30, 5), "x");
});

test("a shorter list never leaves the row on a slide that is gone", () => {
  assert.equal(clampSlide(5, 2), 2);
  assert.equal(clampSlide(1, -1), 0);
});
