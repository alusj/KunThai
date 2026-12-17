import assert from "node:assert/strict";
import test from "node:test";

import { isStoredFileRef, loadRecordFiles, storeRecordFiles, storedFileName } from "./postOutboxFiles.js";

test("a kept file is named after its post, its part and its type", () => {
  assert.equal(storedFileName("fd1c4e4f-4636", "video_file", { name: "IMG_5852.mp4" }), "fd1c4e4f-4636.video_file.mp4");
  assert.equal(storedFileName("fd1c4e4f-4636", "image_file", { name: "photo.JPG" }), "fd1c4e4f-4636.image_file.jpg");
  assert.equal(storedFileName("fd1c4e4f-4636", "video_file", { name: "clip" }), "fd1c4e4f-4636.video_file.mp4");
  assert.equal(storedFileName("../x", "video_file", { name: "a.mp4" }), "x.video_file.mp4");
  assert.equal(storedFileName("", "video_file", { name: "a.mp4" }), "");
});

test("only a named file on disk counts as a stored file", () => {
  assert.equal(isStoredFileRef({ __ktOutboxFile: "a.video_file.mp4", size: 10 }), true);
  assert.equal(isStoredFileRef({ name: "a.mp4" }), false);
  assert.equal(isStoredFileRef(null), false);
});

test("off the iPhone a post is kept and read back exactly as it is", async () => {
  const record = { id: "abc", postInput: { body: "hello", video_file: null } };
  assert.equal(await storeRecordFiles(record), record);
  assert.equal(await loadRecordFiles(record.postInput), record.postInput);
});
