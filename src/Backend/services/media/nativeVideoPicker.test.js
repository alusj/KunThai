import assert from "node:assert/strict";
import test from "node:test";

import { acceptsOnlyVideo } from "./nativeVideoPicker.js";

test("only a video-only upload button uses KunThai's own picker", () => {
  assert.equal(acceptsOnlyVideo("video/*"), true);
  assert.equal(acceptsOnlyVideo("video/mp4, video/quicktime"), true);
  assert.equal(acceptsOnlyVideo(".mp4,.mov"), true);
  assert.equal(acceptsOnlyVideo("image/*,video/*"), false);
  assert.equal(acceptsOnlyVideo("image/*"), false);
  assert.equal(acceptsOnlyVideo(""), false);
});
