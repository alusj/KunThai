import assert from "node:assert/strict";
import test from "node:test";

import { deletableKeys, MediaPolicyError, planPublicUpload } from "./publicMediaPolicy.js";

const R2 = "https://media.kunthai.app";

test("an upload stays in the person's own folder of a public bucket", () => {
  assert.deepEqual(planPublicUpload({ userId: "u1", bucket: "transport-public-media", path: "u1/fleet/a.jpg", contentType: "image/jpeg", size: 10 }), {
    bucket: "transport-public-media", path: "u1/fleet/a.jpg", key: "transport-public-media/u1/fleet/a.jpg", contentType: "image/jpeg", size: 10,
  });
  const refused = [
    { userId: "", bucket: "explore-media", path: "u1/a.jpg", contentType: "image/jpeg", size: 1 },
    { userId: "u1", bucket: "explore-media", path: "u2/a.jpg", contentType: "image/jpeg", size: 1 },
    { userId: "u1", bucket: "explore-media", path: "u1/../u2/a.jpg", contentType: "image/jpeg", size: 1 },
    { userId: "u1", bucket: "marketplace-business-documents", path: "u1/a.jpg", contentType: "image/jpeg", size: 1 },
    { userId: "u1", bucket: "marketplace-business-media", path: "u1/documents/id.jpg", contentType: "image/jpeg", size: 1 },
    { userId: "u1", bucket: "transport-public-media", path: "u1/fleet/a.mp4", contentType: "video/mp4", size: 1 },
    { userId: "u1", bucket: "explore-media", path: "u1/a.html", contentType: "text/html", size: 1 },
    { userId: "u1", bucket: "explore-media", path: "u1/a.mp4", contentType: "video/mp4", size: 11 * 1024 * 1024 },
    { userId: "u1", bucket: "explore-media", path: "u1/a.jpg", contentType: "image/jpeg", size: 0 },
  ];
  for (const input of refused) assert.throws(() => planPublicUpload(input), MediaPolicyError, JSON.stringify(input));
});

test("a small copy is always a JPEG", () => {
  assert.equal(planPublicUpload({ userId: "u1", bucket: "explore-media", path: "u1/a.png.sm.jpg", contentType: "image/jpeg", size: 9 }).key, "explore-media/u1/a.png.sm.jpg");
  assert.throws(() => planPublicUpload({ userId: "u1", bucket: "explore-media", path: "u1/a.png.sm.jpg", contentType: "video/mp4", size: 9 }), MediaPolicyError);
  // SVG can carry scripts, so it is never public media.
  assert.throws(() => planPublicUpload({ userId: "u1", bucket: "explore-media", path: "u1/a.svg", contentType: "image/svg+xml", size: 9 }), MediaPolicyError);
});

test("deletes only the person's own R2 files, with their small copies", () => {
  const keys = deletableKeys({
    userId: "u1",
    r2Base: R2,
    urls: [
      `${R2}/explore-media/u1/a.jpg`,
      `${R2}/explore-media/u2/b.jpg`,
      "https://gwiqnoymozmvzhfjvysy.supabase.co/storage/v1/object/public/explore-media/u1/c.jpg",
      "https://elsewhere.example/explore-media/u1/d.jpg",
      `${R2}/marketplace-business-media/u1/products/videos/v.mp4#t=0,5`,
    ],
  });
  assert.deepEqual(keys, [
    "explore-media/u1/a.jpg",
    "explore-media/u1/a.jpg.sm.jpg",
    "marketplace-business-media/u1/products/videos/v.mp4",
    "marketplace-business-media/u1/products/videos/v.mp4.sm.jpg",
  ]);
});
