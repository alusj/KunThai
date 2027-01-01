// Shared request limits for the Vercel API.
//
// Counts live in Postgres (kunthai_rate_limit_hits, migration
// 20270115093700) so every serverless instance sees the same numbers, and the
// check-and-count is one atomic call (kunthai_rate_limit_hit). If the database
// can't be reached the request is allowed: a limit must never take the app
// down, it only stops abuse.

import { createClient } from "@supabase/supabase-js";

let adminClient = null;

/** The service-role database client, or null when it is not set up. */
export function getAdminClient() {
  if (adminClient) return adminClient;
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  adminClient = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return adminClient;
}

/** The caller's IP as Vercel reports it (Vercel overwrites these headers). */
export function requestIp(req) {
  const headers = req?.headers || {};
  const first = (value) => String(value || "").split(",")[0].trim();
  return first(headers["x-vercel-forwarded-for"]) || first(headers["x-forwarded-for"]) || first(headers["x-real-ip"]) || String(req?.socket?.remoteAddress || "");
}

/**
 * Record one hit for each rule and answer whether all are within their limit.
 * rules: [{ bucket, subject, windowSeconds, max }]
 * Returns { ok: true } or { ok: false, retryAfterSeconds }.
 * `failClosed`: refuse when the count can't be checked (for paid services).
 */
export async function checkRateLimits(rules, { client = getAdminClient(), failClosed = false } = {}) {
  if (!client) return failClosed ? { ok: false, retryAfterSeconds: 60 } : { ok: true, skipped: true };
  for (const rule of rules) {
    if (!rule?.subject) continue;
    try {
      const { data, error } = await client.rpc("kunthai_rate_limit_hit", {
        p_bucket: String(rule.bucket),
        p_subject: String(rule.subject),
        p_window_seconds: Math.max(1, Math.round(rule.windowSeconds)),
        p_max: Math.max(1, Math.round(rule.max)),
      });
      if (error) {
        if (failClosed) return { ok: false, retryAfterSeconds: 60 };
        console.warn(`[rate-limit] ${rule.bucket} check unavailable (${error.code || "error"}); allowing`);
        continue;
      }
      if (data === false) return { ok: false, retryAfterSeconds: Math.min(rule.windowSeconds, 3600) };
    } catch {
      // Network trouble: allow, unless the caller said otherwise.
      if (failClosed) return { ok: false, retryAfterSeconds: 60 };
    }
  }
  return { ok: true };
}

/** Send the standard "too many requests" answer. */
export function sendRateLimited(res, retryAfterSeconds = 60) {
  res.setHeader("Retry-After", String(retryAfterSeconds));
  return res.status(429).json({ ok: false, code: "rate_limited", reason: "Too many requests. Please wait a moment and try again.", retryAfterSeconds });
}
