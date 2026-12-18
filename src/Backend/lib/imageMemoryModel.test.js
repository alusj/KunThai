import assert from "node:assert/strict";
import test from "node:test";

import { isSmallCopy, smallCopiesToWarm, touchRecent } from "./imageMemoryModel.js";

const HOST = "https://abc.supabase.co/storage/v1/object/public";
const PHOTO_A = `${HOST}/explore-media/u1/image-1.jpg`;
const PHOTO_B = `${HOST}/marketplace-business-media/u2/products/covers/2.png`;
const VIDEO = `${HOST}/explore-media/u1/video-1.mp4`;

test("the recently-used list keeps the newest entries and drops the oldest", () => {
  const list = new Map();
  assert.deepEqual(touchRecent(list, "a", 1, 2), []);
  assert.deepEqual(touchRecent(list, "b", 2, 2), []);
  // Seeing "a" again makes it the newest, so "b" is the one to go.
  assert.deepEqual(touchRecent(list, "a", 1, 2), []);
  assert.deepEqual(touchRecent(list, "c", 3, 2), [2]);
  assert.deepEqual([...list.keys()], ["a", "c"]);
});

test("only small copies count as small copies", () => {
  assert.equal(isSmallCopy(`${PHOTO_A}.sm.jpg`), true);
  assert.equal(isSmallCopy(PHOTO_A), false);
  assert.equal(isSmallCopy(""), false);
});

test("photos are loaded ahead as their small copies, once each, up to the limit", () => {
  assert.deepEqual(
    smallCopiesToWarm([PHOTO_A, PHOTO_A, "", null, PHOTO_B], 480, null, 12),
    [`${PHOTO_A}.sm.jpg`, `${PHOTO_B}.sm.jpg`],
  );
  assert.deepEqual(smallCopiesToWarm([PHOTO_A, PHOTO_B], 480, null, 1), [`${PHOTO_A}.sm.jpg`]);
});

test("nothing large is loaded ahead", () => {
  // Shown wider than the small copy, a video, a photo whose small copy is
  // missing, or a photo from elsewhere: all would need the original.
  assert.deepEqual(smallCopiesToWarm([PHOTO_A], 960, null, 12), []);
  assert.deepEqual(smallCopiesToWarm([VIDEO], 480, null, 12), []);
  assert.deepEqual(smallCopiesToWarm([PHOTO_A], 480, new Set([PHOTO_A]), 12), []);
  assert.deepEqual(smallCopiesToWarm(["https://lh3.googleusercontent.com/a/x"], 128, null, 12), []);
});
