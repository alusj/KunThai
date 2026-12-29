import assert from "node:assert/strict";
import test from "node:test";

import { isSafeObjectPath, parsePublicMediaUrl, r2PublicUrl, siblingPublicUrl, supabaseToR2Url } from "./publicMediaUrl.js";
import { originalOfSmallCopy, smallCopyTarget, smallCopyUrl } from "./smallImageCopyModel.js";

const SB = "https://gwiqnoymozmvzhfjvysy.supabase.co";
const R2 = "https://media.kunthai.app";

test("reads Supabase and R2 addresses of public files", () => {
  assert.deepEqual(parsePublicMediaUrl(`${SB}/storage/v1/object/public/explore-media/u1/video%201.mp4#t=0,15`), {
    provider: "supabase", bucket: "explore-media", path: "u1/video 1.mp4", base: SB,
  });
  assert.deepEqual(parsePublicMediaUrl(`${R2}/transport-public-media/u1/fleet/a.jpg?v=2`, { r2Base: R2 }), {
    provider: "r2", bucket: "transport-public-media", path: "u1/fleet/a.jpg", base: R2,
  });
});

test("ignores private buckets, other hosts and unsafe paths", () => {
  assert.equal(parsePublicMediaUrl(`${SB}/storage/v1/object/public/marketplace-business-documents/u1/id.jpg`), null);
  assert.equal(parsePublicMediaUrl(`${SB}/storage/v1/object/sign/explore-media/u1/a.jpg`), null);
  assert.equal(parsePublicMediaUrl("https://evil.example/explore-media/u1/a.jpg", { r2Base: R2 }), null);
  assert.equal(parsePublicMediaUrl(`${R2}/explore-media/u1/../u2/a.jpg`, { r2Base: R2 }), null);
  assert.equal(parsePublicMediaUrl(`${SB}/storage/v1/object/public/explore-media/a.jpg`, { supabaseUrl: "https://other.supabase.co" }), null);
  assert.equal(parsePublicMediaUrl("blob:https://kunthai.app/1"), null);
  assert.equal(isSafeObjectPath("u1//a.jpg"), false);
});

test("moving a file to R2 changes only the start of its address", () => {
  const before = `${SB}/storage/v1/object/public/marketplace-business-media/u1/products/videos/a%20b.mp4#t=2,9`;
  assert.equal(supabaseToR2Url(before, R2), `${R2}/marketplace-business-media/u1/products/videos/a%20b.mp4#t=2,9`);
  assert.equal(supabaseToR2Url(`${R2}/explore-media/u1/a.jpg`, R2), "");
  assert.equal(r2PublicUrl(R2, "explore-media", "u1/a b.jpg"), `${R2}/explore-media/u1/a%20b.jpg`);
  assert.equal(r2PublicUrl(R2, "explore-verification-evidence", "u1/a.jpg"), "");
});

test("a sibling file stays on the same host", () => {
  assert.equal(siblingPublicUrl(`${R2}/explore-media/u1/v.mp4`, "u1/v-faststart.mp4", { r2Base: R2 }), `${R2}/explore-media/u1/v-faststart.mp4`);
  assert.equal(
    siblingPublicUrl(`${SB}/storage/v1/object/public/explore-media/u1/v.mp4`, "u1/v-faststart.mp4"),
    `${SB}/storage/v1/object/public/explore-media/u1/v-faststart.mp4`,
  );
});

test("small copies work for photos on R2", () => {
  const photo = `${R2}/explore-media/u1/image-1.jpg`;
  assert.deepEqual(smallCopyTarget(photo), { bucket: "explore-media", path: "u1/image-1.jpg" });
  assert.equal(smallCopyUrl(photo, 200), `${photo}.sm.jpg`);
  assert.equal(originalOfSmallCopy(`${photo}.sm.jpg`), photo);
  assert.equal(smallCopyTarget(`${R2}/explore-media/u1/video-1.mp4`), null);
});
