// Server-side safety review of a posted Swip video.
//
// The database no longer lets the app mark its own video "approved"
// (migration 20270106093700): every new video post starts as "pending", which
// only its author can see. The app then calls POST /api/moderate-post with the
// post's id. This module reads the post itself with the service role (the app
// cannot point it at a different, clean file), scans the stored video and its
// caption, and writes the decision: "approved" makes it visible to everyone,
// "blocked" keeps it hidden. Anything that fails leaves the post "pending".

import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { faststartPath, resolveFfmpeg, storagePathFromPublicUrl } from "./videoFaststart.js";

const run = promisify(execFile);

// 10 MB is the app's upload cap; older uploads may be bigger.
export const MAX_REVIEW_VIDEO_BYTES = 60 * 1024 * 1024;
export const REVIEW_FRAME_COUNT = 3;

function bearerToken(req) {
  const match = String(req.headers?.authorization || "").match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

/** Seconds (inside the post's trim window) at which frames are checked. */
export function reviewFrameTimes(post, count = REVIEW_FRAME_COUNT) {
  const start = Math.max(0, Number(post?.video_trim_start) || 0);
  const rawEnd = Number(post?.video_trim_end);
  const end = Number.isFinite(rawEnd) && rawEnd > start ? rawEnd : start + 15;
  const span = end - start;
  return Array.from({ length: count }, (_, index) => Number((start + (span * (index + 0.5)) / count).toFixed(2)));
}

/** Downloads the video and returns JPEG frames (as data URLs) at `times`. */
export async function extractFramesWithFfmpeg(videoUrl, times, { fetchImpl = fetch } = {}) {
  const work = mkdtempSync(join(tmpdir(), "kt-review-"));
  try {
    const response = await fetchImpl(videoUrl);
    if (!response.ok) throw new Error(`download ${response.status}`);
    const declared = Number(response.headers?.get?.("content-length") || 0);
    if (declared > MAX_REVIEW_VIDEO_BYTES) throw new Error("video too large to review");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_REVIEW_VIDEO_BYTES) throw new Error("video too large to review");
    const source = join(work, "source");
    writeFileSync(source, bytes);

    const frames = [];
    for (let index = 0; index < times.length; index += 1) {
      const target = join(work, `frame-${index}.jpg`);
      try {
        await run(resolveFfmpeg(), [
          "-v", "error", "-y", "-ss", String(times[index]), "-i", source,
          "-frames:v", "1", "-vf", "scale='min(720,iw)':-2", "-q:v", "4", target,
        ], { maxBuffer: 1024 * 1024, timeout: 15_000 });
        const jpeg = readFileSync(target);
        if (jpeg.byteLength) frames.push(`data:image/jpeg;base64,${jpeg.toString("base64")}`);
      } catch {
        // A time past the end of a short clip has no frame; the others still count.
      }
    }
    return frames;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function isFaststartCopyOf(currentUrl, scannedUrl, supabaseUrl) {
  const scannedPath = storagePathFromPublicUrl(scannedUrl, supabaseUrl);
  const currentPath = storagePathFromPublicUrl(currentUrl, supabaseUrl);
  return Boolean(scannedPath && currentPath && currentPath === faststartPath(scannedPath));
}

/**
 * Writes the decision, only while the post still shows the file that was
 * scanned (or the server's faststart copy of it, which has the same picture).
 */
async function writeDecision(admin, post, status, supabaseUrl) {
  const attempt = (videoUrl) => admin
    .from("explore_posts")
    .update({ moderation_status: status })
    .eq("id", post.id)
    .eq("video_url", videoUrl)
    .select("id, moderation_status, video_url");

  let { data, error } = await attempt(post.video_url);
  if (error) throw new Error(`update: ${error.message || error}`);
  if (data?.length) return data[0];

  const { data: current, error: readError } = await admin
    .from("explore_posts")
    .select("id, video_url, moderation_status")
    .eq("id", post.id)
    .maybeSingle();
  if (readError) throw new Error(`reread: ${readError.message || readError}`);
  if (!current) return null;
  if (current.video_url !== post.video_url && isFaststartCopyOf(current.video_url, post.video_url, supabaseUrl)) {
    ({ data, error } = await attempt(current.video_url));
    if (error) throw new Error(`update: ${error.message || error}`);
    return data?.[0] || null;
  }
  return null;
}

/**
 * @param {object} deps
 * @param {() => object | null} deps.createAdmin  Service-role client, or null when not configured.
 * @param {(token: string) => Promise<{ id: string } | null>} deps.authenticate
 * @param {(text: string) => { ok: boolean, flags: string[] }} deps.checkText
 * @param {(dataUrl: string, name: string) => Promise<{ status: string, flags: string[] }>} deps.checkImage
 * @param {(videoUrl: string) => Promise<{ status: string, flags: string[] }>} deps.checkVideoUrl
 * @param {(videoUrl: string, times: number[]) => Promise<string[]>} [deps.extractFrames]
 * @param {() => boolean} deps.moderationEnabled
 * @param {() => string} deps.supabaseUrl
 */
export function createVideoPostReviewer({
  createAdmin,
  authenticate,
  checkText,
  checkImage,
  checkVideoUrl,
  extractFrames = extractFramesWithFfmpeg,
  moderationEnabled,
  supabaseUrl,
}) {
  async function scan(post) {
    const text = checkText(post.body || "");
    if (!text.ok) {
      return { decision: "blocked", flags: text.flags, reason: "This post cannot be published because the text may violate KunThai safety rules." };
    }

    let frames = [];
    try {
      frames = await extractFrames(post.video_url, reviewFrameTimes(post));
    } catch (error) {
      console.warn("[KunThai video review] frame extraction failed", error?.message || error);
    }

    if (frames.length) {
      for (let index = 0; index < frames.length; index += 1) {
        const result = await checkImage(frames[index], `video-frame-${index + 1}.jpg`);
        if (result.status === "blocked") {
          return { decision: "blocked", flags: result.flags, reason: "This video cannot be published because it may violate KunThai safety rules." };
        }
        if (result.status !== "approved") {
          return { decision: "failed", flags: result.flags, reason: "KunThai could not complete the video safety scan. It will try again." };
        }
      }
      return { decision: "approved", flags: [], reason: "Video approved." };
    }

    // No frames (unusual format): Sightengine reads the stored file itself.
    const result = await checkVideoUrl(post.video_url);
    if (result.status === "blocked") {
      return { decision: "blocked", flags: result.flags, reason: "This video cannot be published because it may violate KunThai safety rules." };
    }
    if (result.status === "approved") return { decision: "approved", flags: [], reason: "Video approved." };
    return { decision: "failed", flags: result.flags, reason: "KunThai could not complete the video safety scan. It will try again." };
  }

  /**
   * Reviews one saved post and writes the decision. Used by the app's call
   * (below) and right after the faststart check (api/explore-video-fix.js),
   * which every app version since November makes after posting a video.
   */
  async function decide(admin, post) {
    const status = String(post?.moderation_status || "").toLowerCase();
    if (!post?.video_url || ["approved", "legacy", "not_required"].includes(status)) {
      return { decision: "approved", reason: "Already reviewed.", flags: [], post };
    }
    if (status === "blocked") {
      return { decision: "blocked", reason: "This video cannot be published because it may violate KunThai safety rules.", flags: ["already-blocked"] };
    }

    const verdict = moderationEnabled()
      ? await scan(post)
      : { decision: "approved", flags: ["moderation-disabled"], reason: "Automated moderation is turned off on this server." };
    if (verdict.decision === "failed") return verdict;

    try {
      const updated = await writeDecision(admin, post, verdict.decision, supabaseUrl());
      if (!updated) {
        return { decision: "failed", reason: "The post changed during the scan. KunThai will check it again.", flags: ["post-changed"] };
      }
      return { ...verdict, post: updated };
    } catch (writeError) {
      console.error("[KunThai video review] decision not saved", post.id, writeError?.message || writeError);
      return { decision: "failed", reason: "KunThai could not save the review. It will try again.", flags: ["decision-not-saved"] };
    }
  }

  async function reviewVideoPost(req, res) {
    const admin = createAdmin();
    if (!admin) {
      return res.status(503).json({ ok: false, decision: "failed", reason: "Video review is not configured.", flags: ["service-role-missing"] });
    }

    const body = req.body && typeof req.body === "object" ? req.body : {};
    // The token may come in the body: a very large one was refused as a header.
    const token = bearerToken(req) || String(body.accessToken || "").trim();
    const user = token ? await authenticate(token).catch(() => null) : null;
    if (!user?.id) {
      return res.status(401).json({ ok: false, decision: "failed", reason: "Sign in again to finish posting this video.", flags: ["unauthenticated"] });
    }

    const postId = String(body.postId || "").trim();
    const { data: post, error } = await admin
      .from("explore_posts")
      .select("id, user_id, body, video_url, video_trim_start, video_trim_end, moderation_status")
      .eq("id", postId)
      .maybeSingle();
    if (error) return res.status(502).json({ ok: false, decision: "failed", reason: "Unable to load this post.", flags: ["lookup-failed"] });
    if (!post) return res.status(404).json({ ok: false, decision: "failed", reason: "This post no longer exists.", flags: ["not-found"] });
    if (post.user_id !== user.id) return res.status(403).json({ ok: false, decision: "failed", reason: "Not your post.", flags: ["not-owner"] });

    const result = await decide(admin, post);
    return res.status(200).json({ ok: result.decision === "approved", ...result });
  }

  reviewVideoPost.decide = decide;
  return reviewVideoPost;
}
