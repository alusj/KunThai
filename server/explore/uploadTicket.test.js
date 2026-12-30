import assert from "node:assert/strict";
import test from "node:test";

import { MAX_EXPLORE_UPLOAD_BYTES, planUpload, UploadTicketError } from "./uploadTicket.js";

test("a video ticket stays inside the person's own folder", () => {
  const plan = planUpload({ userId: "u1", mediaType: "video", contentType: "video/quicktime", size: 1000, now: 5, nonce: "ab/../c" });
  assert.equal(plan.path, "u1/video-5-abc.mov");
  assert.equal(plan.contentType, "video/quicktime");
});

test("refuses a missing user, wrong type, empty or oversized file", () => {
  const cases = [
    { userId: "", mediaType: "video", contentType: "video/mp4", size: 1 },
    { userId: "u1", mediaType: "script", contentType: "video/mp4", size: 1 },
    { userId: "u1", mediaType: "video", contentType: "text/html", size: 1 },
    { userId: "u1", mediaType: "video", contentType: "video/mp4", size: 0 },
    { userId: "u1", mediaType: "video", contentType: "video/mp4", size: MAX_EXPLORE_UPLOAD_BYTES + 1 },
  ];
  for (const input of cases) assert.throws(() => planUpload(input), UploadTicketError);
});

test("an untyped file gets the kind's default type", () => {
  assert.deepEqual(planUpload({ userId: "u1", mediaType: "video", contentType: "", size: 9, now: 1 }), {
    path: "u1/video-1.mp4",
    contentType: "video/mp4",
  });
});

test("profile and Space covers get a ticket, photos only", () => {
  const plan = planUpload({ userId: "u1", mediaType: "profile-cover", contentType: "image/jpeg", size: 9, now: 1 });
  assert.deepEqual(plan, { path: "u1/profile-cover-1.jpg", contentType: "image/jpeg" });
  assert.throws(() => planUpload({ userId: "u1", mediaType: "profile-cover", contentType: "video/mp4", size: 9 }), UploadTicketError);
});

test("a photo's tiny copy goes in its name, and only a real one", () => {
  const plan = (more) => planUpload({ userId: "user-1", mediaType: "image", contentType: "image/jpeg", size: 1000, now: 5, nonce: "ab", ...more }).path;
  assert.equal(plan({ preview: "YJqGPQw7sFlslqhFafSE-HlJl4_" }), "user-1/image-5-ab.pvYJqGPQw7sFlslqhFafSE-HlJl4_.jpg");
  assert.equal(plan({ preview: "../../other/person.jpg" }), "user-1/image-5-ab.jpg");
  assert.equal(plan({ preview: undefined }), "user-1/image-5-ab.jpg");
  assert.equal(plan({ mediaType: "video", contentType: "video/mp4", preview: "YJqGPQw7sFlslqhFafSE" }), "user-1/video-5-ab.mp4");
});

test("a comment voice note gets a ticket, audio only", () => {
  assert.deepEqual(planUpload({ userId: "u1", mediaType: "comment-audio", contentType: "audio/mp4", size: 9, now: 1 }), {
    path: "u1/comment-audio-1.m4a",
    contentType: "audio/mp4",
  });
  assert.throws(() => planUpload({ userId: "u1", mediaType: "comment-audio", contentType: "video/mp4", size: 9 }), UploadTicketError);
});
