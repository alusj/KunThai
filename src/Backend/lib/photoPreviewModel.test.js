import assert from "node:assert/strict";
import test from "node:test";

import {
  codeOfPixels, keptPreviewKey, photoPreviewRatio, photoPreviewUrl, previewCodeOf, previewSourceSize, setKeptPreviews, withPreviewCode,
} from "./photoPreviewModel.js";
import { smallCopyTarget, smallCopyUrl, originalOfSmallCopy } from "./smallImageCopyModel.js";

const BASE = "https://x.supabase.co/storage/v1/object/public/explore-media/";

// 60 x 40: warm left, blue right.
function pixels(width = 60, height = 40) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) rgba.set(x < width / 2 ? [220, 90, 30, 255] : [20, 60, 200, 255], (y * width + x) * 4);
  }
  return rgba;
}

test("a photo's tiny copy fits in its file name, well under 200 bytes", () => {
  const code = codeOfPixels(60, 40, pixels());
  assert.ok(code.length >= 14 && code.length <= 48, code);
  const url = BASE + withPreviewCode("user-1/image-5.jpg", code);
  assert.match(url, /^https:\/\/[\w./-]+$/);
  assert.equal(previewCodeOf(url), code);
  assert.equal(previewCodeOf(`${url}?t=1`), code);
  assert.match(photoPreviewUrl(url), /^data:image\/png;base64,/);
  assert.ok(Math.abs(photoPreviewRatio(url) - 1.5) < 0.3);
});

test("the name still works for the small copy and its original", () => {
  const url = BASE + withPreviewCode("user-1/image-5.png", codeOfPixels(60, 40, pixels()));
  assert.equal(smallCopyTarget(url).bucket, "explore-media");
  const small = smallCopyUrl(url, 640);
  assert.equal(small, `${url}.sm.jpg`);
  assert.equal(originalOfSmallCopy(small), url);
  assert.equal(previewCodeOf(small), previewCodeOf(url));
});

test("without a code nothing changes", () => {
  assert.equal(withPreviewCode("user-1/image-5.jpg", ""), "user-1/image-5.jpg");
  assert.equal(withPreviewCode("user-1/image-5.jpg", "../evil"), "user-1/image-5.jpg");
  assert.equal(photoPreviewUrl(`${BASE}user-1/image-5.jpg`), "");
  assert.equal(photoPreviewUrl("blob:https://localhost/abc"), "");
  assert.equal(photoPreviewUrl(""), "");
});

test("a broken code is no tiny copy, not an error", () => {
  assert.doesNotThrow(() => photoPreviewUrl(`${BASE}user-1/a.pv--------------.jpg`));
});

test("a photo from before is found by its path, as is its small copy", () => {
  const url = `${BASE}user%201/image-5.jpg`;
  const key = keptPreviewKey(url);
  assert.equal(key.length, 8);
  assert.equal(keptPreviewKey(`${url}.sm.jpg`), key);
  assert.equal(keptPreviewKey(`${BASE}user 1/image-5.jpg?v=2`), key);
  assert.notEqual(keptPreviewKey(`${BASE}user-1/image-6.jpg`), key);
  const code = codeOfPixels(60, 40, pixels());
  setKeptPreviews({ [key]: code });
  assert.equal(previewCodeOf(`${url}.sm.jpg`), code);
  setKeptPreviews(null);
});

test("every photo kept from before has a tiny copy that can be drawn", async () => {
  const { KEPT_WORDS } = await import("./photoPreviewsKept.js");
  assert.ok(KEPT_WORDS.length > 500);
  assert.equal(new Set(KEPT_WORDS.map((word) => word.slice(0, 8))).size, KEPT_WORDS.length);
  KEPT_WORDS.forEach((word) => {
    assert.match(photoPreviewUrl(`${BASE}a.pv${word.slice(8)}.jpg`), /^data:image\/png;base64,/, word);
    assert.ok(word.length <= 8 + 48);
  });
  setKeptPreviews(null);
});

test("a photo is measured at 100 pixels at most", () => {
  assert.deepEqual(previewSourceSize(4000, 3000), { width: 100, height: 75 });
  assert.deepEqual(previewSourceSize(50, 20), { width: 50, height: 20 });
  assert.equal(previewSourceSize(0, 0), null);
});
