#!/usr/bin/env node
// Copies KunThai's public media from Supabase Storage to Cloudflare R2.
//
//   node scripts/r2-media/copy-to-r2.mjs            # dry run: lists what it would copy
//   node scripts/r2-media/copy-to-r2.mjs --apply    # copies, then checks each file's size on R2
//
// Needs (e.g. from `vercel env pull .env.r2` then `set -a; . ./.env.r2; set +a`):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY     (to list the buckets)
//   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, MEDIA_PUBLIC_BASE_URL
// MEDIA_STORAGE_PROVIDER does not need to be "r2" for this: copying first,
// switching later, is the intended order.
//
// Safe to run again: a file already on R2 with the same size is skipped.
// Nothing is deleted from Supabase. UrMall seller documents (".../documents/")
// are never copied. A report is written to r2-copy-report.json.

import { writeFileSync } from "node:fs";

import { headObject, putObject, r2Config } from "../../server/media/r2.js";
import { PUBLIC_MEDIA_BUCKETS, r2ObjectKey } from "../../src/Backend/lib/publicMediaUrl.js";

const apply = process.argv.includes("--apply");
const supabaseUrl = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "");
const r2 = r2Config(process.env, { requireSwitch: false });

if (!supabaseUrl || !serviceKey || !r2) {
  console.error("Missing settings: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and the R2_* / MEDIA_PUBLIC_BASE_URL values are needed.");
  process.exit(1);
}

const isPrivateDocument = (bucket, path) => bucket === "marketplace-business-media" && path.split("/")[1] === "documents";

async function listFolder(bucket, prefix) {
  const files = [];
  for (let offset = 0; ; offset += 1000) {
    const response = await fetch(`${supabaseUrl}/storage/v1/object/list/${bucket}`, {
      method: "POST",
      headers: { authorization: `Bearer ${serviceKey}`, apikey: serviceKey, "content-type": "application/json" },
      body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: "name", order: "asc" } }),
    });
    if (!response.ok) throw new Error(`list ${bucket}/${prefix}: ${response.status}`);
    const entries = await response.json();
    for (const entry of entries) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.id === null) files.push(...(await listFolder(bucket, path)));
      else files.push({ bucket, path, size: Number(entry.metadata?.size || 0), type: entry.metadata?.mimetype || "application/octet-stream" });
    }
    if (entries.length < 1000) return files;
  }
}

function publicUrl(bucket, path) {
  return `${supabaseUrl}/storage/v1/object/public/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

async function copyOne(file) {
  const key = r2ObjectKey(file.bucket, file.path);
  const existing = await headObject(r2, key);
  if (existing && existing === file.size) return "already";
  if (!apply) return "would_copy";
  const response = await fetch(publicUrl(file.bucket, file.path));
  if (!response.ok) throw new Error(`download ${response.status}`);
  const body = Buffer.from(await response.arrayBuffer());
  if (file.size && body.length !== file.size) throw new Error(`downloaded ${body.length} of ${file.size} bytes`);
  await putObject(r2, key, body, file.type);
  const stored = await headObject(r2, key);
  if (stored !== body.length) throw new Error(`R2 has ${stored} of ${body.length} bytes`);
  return "copied";
}

async function main() {
  const all = [];
  for (const bucket of PUBLIC_MEDIA_BUCKETS) all.push(...(await listFolder(bucket, "")));
  const files = all.filter((file) => !isPrivateDocument(file.bucket, file.path));
  const skippedDocuments = all.length - files.length;
  console.log(`${files.length} public files (${(files.reduce((sum, f) => sum + f.size, 0) / 1e6).toFixed(1)} MB); ${skippedDocuments} seller documents left out.`);

  const results = { copied: [], already: [], would_copy: [], failed: [] };
  let next = 0;
  async function worker() {
    while (next < files.length) {
      const file = files[next++];
      try {
        results[await copyOne(file)].push(`${file.bucket}/${file.path}`);
      } catch (error) {
        results.failed.push({ file: `${file.bucket}/${file.path}`, error: String(error?.message || error) });
      }
      const done = results.copied.length + results.already.length + results.would_copy.length + results.failed.length;
      if (done % 50 === 0) console.log(`${done}/${files.length}`);
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));

  writeFileSync("r2-copy-report.json", JSON.stringify({ apply, at: new Date().toISOString(), ...results }, null, 2));
  console.log(
    apply
      ? `Copied ${results.copied.length}, already there ${results.already.length}, failed ${results.failed.length}.`
      : `Dry run: would copy ${results.would_copy.length}, already there ${results.already.length}, failed to check ${results.failed.length}.`,
  );
  if (results.failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
