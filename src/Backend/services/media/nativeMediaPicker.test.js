import assert from "node:assert/strict";
import test from "node:test";

import { pickerRequest } from "./nativeMediaPicker.js";

test("a photo button takes one photo, on the tap", () => {
  for (const accept of ["image/*", "image/png,image/jpeg,image/webp", ".jpg,.png"]) {
    const request = pickerRequest({ accept });
    assert.equal(request.photos, true, accept);
    assert.equal(request.videos, false, accept);
    assert.equal(request.limit, 1, accept);
  }
});

test("a video button takes videos only", () => {
  for (const accept of ["video/*", "video/mp4, video/quicktime", ".mp4,.mov"]) {
    const request = pickerRequest({ accept });
    assert.equal(request.photos, false, accept);
    assert.equal(request.videos, true, accept);
  }
});

test("a post button takes both, a papers button photos and its file types", () => {
  const both = pickerRequest({ accept: "image/*,video/*" });
  assert.ok(both.photos && both.videos);
  const papers = pickerRequest({ accept: "image/*,.pdf" });
  assert.equal(papers.photos, true);
  assert.equal(papers.videos, false);
  assert.deepEqual(papers.fileTypes, ["image/*", ".pdf"]);
});

test("a button that names no type takes photos and any file", () => {
  assert.deepEqual(pickerRequest({ accept: "" }), { photos: true, videos: false, fileTypes: [], limit: 1 });
});

test("a documents-only button has nothing to do with photos", () => {
  const request = pickerRequest({ accept: "application/pdf" });
  assert.ok(!request.photos && !request.videos);
});

test("a button for several photos has no limit until its screen sends one", () => {
  assert.equal(pickerRequest({ accept: "image/*", multiple: true }).limit, 0);
});
