// /api/explore-video-fix — makes a Swip video a faststart MP4 on the server.
// POST from the app right after a video post; GET from the daily Vercel cron.
// See server/explore/videoFaststart.js and server/explore/videoFixHandler.js.

import { createClient } from "@supabase/supabase-js";

import { handleCors } from "../server/cors.js";
import { ensurePostVideoFaststart } from "../server/explore/videoFaststart.js";
import { createVideoFixHandler } from "../server/explore/videoFixHandler.js";
import { reviewVideoPost } from "./moderate-post.js";

const supabaseUrl = () => process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } };

const handleVideoFix = createVideoFixHandler({
  createAdmin() {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
    return supabaseUrl() && key ? createClient(supabaseUrl(), key, clientOptions) : null;
  },
  async authenticate(token) {
    const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
    if (!supabaseUrl() || !key) return null;
    const { data, error } = await createClient(supabaseUrl(), key, clientOptions).auth.getUser(token);
    return error ? null : data?.user || null;
  },
  async ensure(post) {
    const admin = createClient(supabaseUrl(), process.env.SUPABASE_SERVICE_ROLE_KEY || "", clientOptions);
    let faststart;
    let faststartError = null;
    try {
      faststart = await ensurePostVideoFaststart({ post, supabaseUrl: supabaseUrl(), admin });
    } catch (error) {
      faststartError = error;
    }
    // Then the safety review (server/explore/videoPostReview.js): a new video
    // stays "pending", seen only by its author, until it is approved. App
    // versions from before the review call still make this one after posting.
    let review = { decision: "failed" };
    try {
      const { data: saved } = await admin
        .from("explore_posts")
        .select("id, user_id, body, video_url, video_trim_start, video_trim_end, moderation_status")
        .eq("id", post.id)
        .maybeSingle();
      if (saved) review = await reviewVideoPost.decide(admin, saved);
    } catch (reviewError) {
      console.error("[explore-video-fix] review", post.id, reviewError?.message || reviewError);
    }
    if (faststartError) throw faststartError;
    return { ...faststart, review: review.decision };
  },
});

export default async function handler(req, res) {
  if (handleCors(req, res)) return undefined;
  return handleVideoFix(req, res);
}
