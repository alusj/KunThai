// explore-verification-purge: deletes Explore verification evidence files
// (ID documents, selfies, professional documents) whose retention date has
// passed, then marks their rows purged. Called once a day by pg_cron through
// public.explore_verification_request_purge() (migration
// 20261221130600_explore_verification_lifecycle.sql), deployed with
// verify_jwt off and protected by the x-purge-secret header instead.
//
// Environment: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (provided by Supabase),
// EXPLORE_PURGE_SECRET (the same value as the Vault secret
// kunthai_explore_purge_secret).
//
// Logs counts only: never paths, file names, users or document contents.

import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const PURGE_SECRET = Deno.env.get("EXPLORE_PURGE_SECRET") ?? "";
const BATCH = 200;
const MAX_BATCHES = 10;

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

// Constant-time comparison, so the secret cannot be guessed byte by byte.
function sameSecret(given: string, expected: string) {
  if (!given || !expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let index = 0; index < given.length; index += 1) diff |= given.charCodeAt(index) ^ expected.charCodeAt(index);
  return diff === 0;
}

type DueRow = { id: string; storage_bucket: string; storage_path: string };

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!PURGE_SECRET || !sameSecret(request.headers.get("x-purge-secret") ?? "", PURGE_SECRET)) {
    return json({ error: "Not authorized" }, 401);
  }

  let purged = 0;
  let failed = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const { data, error } = await admin.rpc("explore_verification_evidence_due_for_purge", { p_limit: BATCH });
    if (error) {
      console.error("explore-verification-purge: could not list due evidence");
      return json({ purged, failed, error: "list failed" }, 500);
    }
    const rows = (data ?? []) as DueRow[];
    if (!rows.length) break;

    const done: string[] = [];
    const byBucket = new Map<string, DueRow[]>();
    rows.forEach((row) => byBucket.set(row.storage_bucket, [...(byBucket.get(row.storage_bucket) ?? []), row]));
    for (const [bucket, items] of byBucket) {
      // remove() succeeds for files already gone, so a retry is safe.
      const { error: removeError } = await admin.storage.from(bucket).remove(items.map((item) => item.storage_path));
      if (removeError) {
        failed += items.length;
        continue;
      }
      done.push(...items.map((item) => item.id));
    }
    if (done.length) {
      const { data: marked, error: markError } = await admin.rpc("explore_verification_mark_evidence_purged", { p_ids: done });
      if (markError) {
        console.error("explore-verification-purge: files removed but rows not marked");
        return json({ purged, failed, error: "mark failed" }, 500);
      }
      purged += Number(marked ?? done.length);
    }
    // Every file in this batch failed: stop instead of retrying the same rows.
    if (!done.length) break;
    if (rows.length < BATCH) break;
  }

  console.log(`explore-verification-purge: purged ${purged}, failed ${failed}`);
  return json({ purged, failed });
});
