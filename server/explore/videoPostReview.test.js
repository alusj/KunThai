import assert from "node:assert/strict";
import test from "node:test";

import { createVideoPostReviewer, reviewFrameTimes } from "./videoPostReview.js";

const SUPABASE = "https://proj.supabase.co";
const VIDEO = `${SUPABASE}/storage/v1/object/public/explore-media/u1/clip.mp4`;
const FASTSTART = `${SUPABASE}/storage/v1/object/public/explore-media/u1/clip-faststart.mp4`;

function response() {
  const res = { statusCode: 0, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
}

// In-memory explore_posts with the update/select chains the reviewer uses.
function fakeAdmin(rows, { afterRead } = {}) {
  const updates = [];
  return {
    updates,
    from() {
      const state = { filters: {}, patch: null };
      const builder = {
        select() { return builder; },
        update(patch) { state.patch = patch; return builder; },
        eq(column, value) {
          state.filters[column] = value;
          if (state.patch && column === "video_url") {
            const row = rows.find((item) => item.id === state.filters.id && item.video_url === value);
            if (row) { Object.assign(row, state.patch); updates.push({ ...state.patch, video_url: value }); }
            const result = Promise.resolve({ data: row ? [{ ...row }] : [], error: null });
            return { select: () => result };
          }
          return builder;
        },
        maybeSingle() {
          const row = rows.find((item) => item.id === state.filters.id);
          const data = row ? { ...row } : null;
          afterRead?.();
          return Promise.resolve({ data, error: null });
        },
      };
      return builder;
    },
  };
}

function reviewer(admin, overrides = {}) {
  return createVideoPostReviewer({
    createAdmin: () => admin,
    authenticate: async (token) => (token === "good" ? { id: "u1" } : null),
    checkText: (text) => (/kill yourself/i.test(text) ? { ok: false, flags: ["self-harm"] } : { ok: true, flags: [] }),
    checkImage: async () => ({ status: "approved", flags: [] }),
    checkVideoUrl: async () => ({ status: "approved", flags: [] }),
    extractFrames: async (_url, times) => times.map(() => "data:image/jpeg;base64,AA=="),
    moderationEnabled: () => true,
    supabaseUrl: () => SUPABASE,
    ...overrides,
  });
}

const request = (postId, token = "good") => ({ headers: { authorization: `Bearer ${token}` }, body: { postId } });

test("frames are taken inside the post's trim window", () => {
  assert.deepEqual(reviewFrameTimes({ video_trim_start: 3, video_trim_end: 9 }), [4, 6, 8]);
  assert.deepEqual(reviewFrameTimes({}), [2.5, 7.5, 12.5]);
});

test("only the signed-in author can ask for a review", async () => {
  const admin = fakeAdmin([{ id: "p1", user_id: "someone-else", video_url: VIDEO, moderation_status: "pending" }]);
  const review = reviewer(admin);
  const anonymous = response();
  await review(request("p1", "bad"), anonymous);
  assert.equal(anonymous.statusCode, 401);
  const notOwner = response();
  await review(request("p1"), notOwner);
  assert.equal(notOwner.statusCode, 403);
  assert.equal(admin.updates.length, 0);
});

test("a clean video is approved by the server", async () => {
  const rows = [{ id: "p1", user_id: "u1", body: "hello", video_url: VIDEO, moderation_status: "pending" }];
  const res = response();
  await reviewer(fakeAdmin(rows))(request("p1"), res);
  assert.equal(res.body.decision, "approved");
  assert.equal(rows[0].moderation_status, "approved");
});

test("a flagged frame or caption blocks the video", async () => {
  const rows = [{ id: "p1", user_id: "u1", body: "", video_url: VIDEO, moderation_status: "pending" }];
  const res = response();
  await reviewer(fakeAdmin(rows), { checkImage: async () => ({ status: "blocked", flags: ["nudity:0.99"] }) })(request("p1"), res);
  assert.equal(res.body.decision, "blocked");
  assert.equal(rows[0].moderation_status, "blocked");

  const captioned = [{ id: "p2", user_id: "u1", body: "kill yourself", video_url: VIDEO, moderation_status: "pending" }];
  const res2 = response();
  await reviewer(fakeAdmin(captioned))(request("p2"), res2);
  assert.equal(res2.body.decision, "blocked");
});

test("a scan that cannot finish leaves the video pending, never approved", async () => {
  const rows = [{ id: "p1", user_id: "u1", body: "", video_url: VIDEO, moderation_status: "pending" }];
  const res = response();
  await reviewer(fakeAdmin(rows), { checkImage: async () => ({ status: "failed", flags: ["sightengine-keys-missing"] }) })(request("p1"), res);
  assert.equal(res.body.decision, "failed");
  assert.equal(rows[0].moderation_status, "pending");

  const noFrames = [{ id: "p2", user_id: "u1", body: "", video_url: VIDEO, moderation_status: "pending" }];
  const res2 = response();
  await reviewer(fakeAdmin(noFrames), {
    extractFrames: async () => [],
    checkVideoUrl: async () => ({ status: "failed", flags: ["sightengine-video-unavailable"] }),
  })(request("p2"), res2);
  assert.equal(noFrames[0].moderation_status, "pending");
});

test("approval follows the server's faststart copy of the same file", async () => {
  const rows = [{ id: "p1", user_id: "u1", body: "", video_url: VIDEO, moderation_status: "pending" }];
  let reads = 0;
  // The faststart job swaps the file right after the reviewer loads the post.
  const admin = fakeAdmin(rows, { afterRead: () => { reads += 1; if (reads === 1) rows[0].video_url = FASTSTART; } });
  const res = response();
  await reviewer(admin)(request("p1"), res);
  assert.equal(res.body.decision, "approved");
  assert.equal(rows[0].moderation_status, "approved");
  assert.equal(rows[0].video_url, FASTSTART);
});

test("a different file swapped in during the scan is not approved", async () => {
  const rows = [{ id: "p1", user_id: "u1", body: "", video_url: VIDEO, moderation_status: "pending" }];
  let reads = 0;
  const admin = fakeAdmin(rows, { afterRead: () => { reads += 1; if (reads === 1) rows[0].video_url = `${SUPABASE}/storage/v1/object/public/explore-media/u1/other.mp4`; } });
  const res = response();
  await reviewer(admin)(request("p1"), res);
  assert.equal(res.body.decision, "failed");
  assert.equal(rows[0].moderation_status, "pending");
});

test("with moderation switched off on the server, posting still works", async () => {
  const rows = [{ id: "p1", user_id: "u1", body: "", video_url: VIDEO, moderation_status: "pending" }];
  const res = response();
  await reviewer(fakeAdmin(rows), { moderationEnabled: () => false, checkImage: async () => { throw new Error("not called"); } })(request("p1"), res);
  assert.equal(rows[0].moderation_status, "approved");
});
