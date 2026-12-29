// /api/media — KunThai's public photos, videos and voice clips on R2.
//
//   GET                         { provider: "r2" | "supabase" }
//   POST { action: "upload", bucket, path, contentType, size, accessToken }
//                               a short-lived upload link for one file in the
//                               person's own folder (see server/media/r2.js)
//   POST { action: "delete", urls, accessToken }
//                               deletes the person's own R2 files
//
// While MEDIA_STORAGE_PROVIDER is not "r2" (or R2 is not set up) this answers
// { provider: "supabase" } and the app uploads to Supabase as before.

import { createClient } from "@supabase/supabase-js";

import { handleCors } from "../server/cors.js";
import { deleteObjects, presignUpload, r2Config } from "../server/media/r2.js";
import { deletableKeys, MediaPolicyError, planPublicUpload } from "../server/media/publicMediaPolicy.js";
import { r2PublicUrl } from "../src/Backend/lib/publicMediaUrl.js";

function bearerToken(req) {
  const match = String(req.headers?.authorization || "").match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

// The token can come in the body: a very large one was refused as a header.
async function authenticatedUser(req) {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
  const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const token = bearerToken(req) || String(body.accessToken || "").trim();
  if (!token || !url || !key) return null;
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.getUser(token);
  return error ? null : data?.user || null;
}

export default async function handler(req, res) {
  if (handleCors(req, res)) return undefined;
  res.setHeader("Cache-Control", "no-store");

  const config = r2Config();
  if (req.method === "GET") {
    return res.status(200).json({ ok: true, provider: config ? "r2" : "supabase" });
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ ok: false, message: "Method not allowed." });
  }
  // Switched off: answer at once, without checking the person.
  if (!config) return res.status(200).json({ ok: true, provider: "supabase" });

  const user = await authenticatedUser(req).catch(() => null);
  if (!user) return res.status(401).json({ ok: false, code: "unauthenticated", message: "Sign in again to continue." });

  const body = req.body && typeof req.body === "object" ? req.body : {};
  try {
    if (body.action === "upload") {
      const plan = planPublicUpload({
        userId: user.id,
        bucket: String(body.bucket || ""),
        path: String(body.path || ""),
        contentType: body.contentType,
        size: body.size,
      });
      const link = presignUpload(config, plan.key, { contentType: plan.contentType, size: plan.size });
      return res.status(200).json({
        ok: true,
        provider: "r2",
        bucket: plan.bucket,
        path: plan.path,
        ...link,
        publicUrl: r2PublicUrl(config.publicBase, plan.bucket, plan.path),
      });
    }
    if (body.action === "delete") {
      const keys = deletableKeys({ userId: user.id, urls: body.urls, r2Base: config.publicBase });
      if (!keys.length) return res.status(200).json({ ok: true, provider: "r2", deleted: 0, failed: 0 });
      const result = await deleteObjects(config, keys);
      return res.status(result.failed.length ? 502 : 200).json({
        ok: !result.failed.length,
        provider: "r2",
        deleted: result.deleted,
        failed: result.failed.length,
      });
    }
    return res.status(400).json({ ok: false, code: "bad_action", message: "Unknown request." });
  } catch (error) {
    if (error instanceof MediaPolicyError) {
      return res.status(error.status).json({ ok: false, code: error.code, message: error.message });
    }
    console.error("[media] unexpected failure", error?.name || "Error");
    return res.status(500).json({ ok: false, code: "media_error", message: "The file could not be handled. Try again." });
  }
}
