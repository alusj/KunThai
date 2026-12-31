// What a signed-in person may upload to, or delete from, KunThai's public
// media on R2 (2026-12-29). Mirrors the Supabase Storage rules these buckets
// have today: a person writes and deletes only inside their own folder
// (first folder = their user id). Seller documents never go to R2.

import { isSafeObjectPath, parsePublicMediaUrl, PUBLIC_MEDIA_BUCKETS, r2ObjectKey } from "../../src/Backend/lib/publicMediaUrl.js";
import { SMALL_COPY_SUFFIX } from "../../src/Backend/lib/smallImageCopyModel.js";

const MiB = 1024 * 1024;

// Same limits as the Supabase buckets (storage.buckets.file_size_limit).
export const BUCKET_RULES = Object.freeze({
  "explore-media": { maxBytes: 10 * MiB, types: ["image/", "video/", "audio/"] },
  "marketplace-business-media": { maxBytes: 50 * MiB, types: ["image/", "video/"] },
  "transport-public-media": { maxBytes: 10 * MiB, types: ["image/"] },
});

// Folders that hold private papers and must stay in a private Supabase bucket.
const PRIVATE_FOLDERS = { "marketplace-business-media": ["documents"] };

export class MediaPolicyError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Checks one upload and returns { bucket, path, key, contentType, size }. */
export function planPublicUpload({ userId, bucket, path, contentType, size }) {
  const rules = BUCKET_RULES[bucket];
  const type = String(contentType || "").split(";")[0].trim().toLowerCase();
  const bytes = Number(size || 0);
  if (!userId) throw new MediaPolicyError(401, "unauthenticated", "Sign in again to continue.");
  if (!rules || !PUBLIC_MEDIA_BUCKETS.includes(bucket)) throw new MediaPolicyError(400, "bad_bucket", "This file cannot be saved here.");
  if (!isSafeObjectPath(path)) throw new MediaPolicyError(400, "bad_path", "This file cannot be saved here.");
  const parts = String(path).split("/");
  if (parts[0] !== userId || parts.length < 2) throw new MediaPolicyError(403, "not_your_folder", "This file cannot be saved here.");
  if ((PRIVATE_FOLDERS[bucket] || []).includes(parts[1])) {
    throw new MediaPolicyError(400, "private_folder", "Documents are kept private and cannot be saved here.");
  }
  if (!type || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(type)) throw new MediaPolicyError(400, "bad_content_type", "This kind of file cannot be posted.");
  // SVG (and other XML/HTML) can carry scripts, so it is never stored as public media.
  if (/svg|xml|html/.test(type)) throw new MediaPolicyError(400, "bad_content_type", "This kind of file cannot be posted.");
  const smallCopy = String(path).endsWith(SMALL_COPY_SUFFIX);
  if (smallCopy ? type !== "image/jpeg" : !rules.types.some((prefix) => type.startsWith(prefix))) {
    throw new MediaPolicyError(400, "bad_content_type", "This kind of file cannot be posted.");
  }
  if (!Number.isFinite(bytes) || bytes <= 0) throw new MediaPolicyError(400, "bad_size", "This file is empty.");
  if (bytes > rules.maxBytes) {
    throw new MediaPolicyError(413, "too_large", `KunThai accepts files up to ${Math.round(rules.maxBytes / MiB)}MB here; trim or compress it and try again.`);
  }
  return { bucket, path, key: r2ObjectKey(bucket, path), contentType: type, size: bytes };
}

/**
 * R2 object keys this person may delete for the given addresses: their own
 * files on this R2 host, each with its small copy. Supabase addresses and
 * anyone else's files are skipped (the app deletes Supabase files itself).
 */
export function deletableKeys({ userId, urls, r2Base }) {
  const keys = new Set();
  for (const url of Array.isArray(urls) ? urls.slice(0, 200) : []) {
    const parsed = parsePublicMediaUrl(url, { r2Base });
    if (!parsed || parsed.provider !== "r2") continue;
    if (!userId || parsed.path.split("/")[0] !== userId) continue;
    keys.add(r2ObjectKey(parsed.bucket, parsed.path));
    if (!parsed.path.endsWith(SMALL_COPY_SUFFIX)) keys.add(r2ObjectKey(parsed.bucket, `${parsed.path}${SMALL_COPY_SUFFIX}`));
  }
  return [...keys];
}
