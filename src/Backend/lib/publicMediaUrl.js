// Addresses of KunThai's public photos, videos and voice clips (2026-12-29).
//
// Public media lives in one of two places while it moves to Cloudflare R2:
//   Supabase: https://<project>.supabase.co/storage/v1/object/public/<bucket>/<path>
//   R2:       https://<media host>/<bucket>/<path>
// The R2 object key is "<bucket>/<path>", so a file keeps the same bucket and
// path in both places and moving it only changes the start of its address.
// Private buckets never move and are never served from R2.
//
// No Supabase, DOM or network access: used by the app and the server, and
// unit-tested.

export const PUBLIC_MEDIA_BUCKETS = Object.freeze(["explore-media", "marketplace-business-media", "transport-public-media"]);

const SUPABASE_PUBLIC_PATH = "/storage/v1/object/public/";

// The media host the app treats as R2. Unset means any https host whose first
// folder is a public bucket name (see parsePublicMediaUrl); the server always
// checks against its own configured host before it deletes anything.
function envMediaBase() {
  try {
    // Exactly `import.meta.env.VITE_…` so Vite substitutes it at build time;
    // the try only covers Node, where import.meta.env is undefined.
    return String(import.meta.env.VITE_MEDIA_PUBLIC_BASE_URL || "").trim();
  } catch {
    return "";
  }
}

export function normalizeBase(base) {
  return String(base || "").trim().replace(/\/+$/, "");
}

function encodePath(path) {
  return String(path || "")
    .split("/")
    .map(encodeURIComponent)
    .join("/");
}

function safeDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return "";
  }
}

// A path the app may write: no empty, "." or ".." parts and no backslashes.
export function isSafeObjectPath(path) {
  const value = String(path || "");
  if (!value || value.length > 512 || value.includes("\\") || value.startsWith("/")) return false;
  return value.split("/").every((part) => part && part !== "." && part !== "..");
}

/** The R2 object key of a file: "<bucket>/<path>". */
export function r2ObjectKey(bucket, path) {
  return `${bucket}/${path}`;
}

/** The public R2 address of a file. */
export function r2PublicUrl(base, bucket, path) {
  const root = normalizeBase(base);
  if (!root || !PUBLIC_MEDIA_BUCKETS.includes(bucket) || !isSafeObjectPath(path)) return "";
  return `${root}/${bucket}/${encodePath(path)}`;
}

/**
 * { provider: "supabase" | "r2", bucket, path, base } of a public media
 * address, or null for anything else (private files, remote photos, data:
 * and blob: previews, small strings). A trimmed video's "#t=…" and any query
 * are ignored.
 *
 * options.r2Base: only that host counts as R2 (the server passes its own).
 * options.supabaseUrl: only that project counts as Supabase.
 */
export function parsePublicMediaUrl(url, options = {}) {
  const value = String(url || "").split("#")[0].split("?")[0];
  if (!/^https:\/\//i.test(value)) return null;

  const storageAt = value.indexOf(SUPABASE_PUBLIC_PATH);
  if (storageAt > 0) {
    const origin = value.slice(0, storageAt);
    if (options.supabaseUrl && normalizeBase(options.supabaseUrl) !== origin) return null;
    const rest = value.slice(storageAt + SUPABASE_PUBLIC_PATH.length);
    const slash = rest.indexOf("/");
    if (slash <= 0) return null;
    const bucket = rest.slice(0, slash);
    const path = safeDecode(rest.slice(slash + 1));
    if (!PUBLIC_MEDIA_BUCKETS.includes(bucket) || !isSafeObjectPath(path)) return null;
    return { provider: "supabase", bucket, path, base: origin };
  }

  const r2Base = normalizeBase(options.r2Base ?? envMediaBase());
  let base;
  let rest;
  if (r2Base) {
    if (!value.startsWith(`${r2Base}/`)) return null;
    base = r2Base;
    rest = value.slice(r2Base.length + 1);
  } else {
    const match = value.match(/^(https:\/\/[^/]+)\/(.+)$/i);
    if (!match) return null;
    [, base, rest] = match;
  }
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const bucket = rest.slice(0, slash);
  const path = safeDecode(rest.slice(slash + 1));
  if (!PUBLIC_MEDIA_BUCKETS.includes(bucket) || !isSafeObjectPath(path)) return null;
  return { provider: "r2", bucket, path, base };
}

/** The same file's address after it moved to R2, or "" when it is not one. */
export function supabaseToR2Url(url, r2Base, options = {}) {
  const parsed = parsePublicMediaUrl(url, { supabaseUrl: options.supabaseUrl });
  if (!parsed || parsed.provider !== "supabase") return "";
  const tail = String(url).slice(String(url).split("#")[0].split("?")[0].length);
  return `${r2PublicUrl(r2Base, parsed.bucket, parsed.path)}${tail}`;
}

/** The address of `path` in `bucket` on the same host as `url` (Supabase or R2). */
export function siblingPublicUrl(url, path, options = {}) {
  const parsed = parsePublicMediaUrl(url, options);
  if (!parsed) return "";
  if (parsed.provider === "r2") return r2PublicUrl(parsed.base, parsed.bucket, path);
  return `${parsed.base}${SUPABASE_PUBLIC_PATH}${parsed.bucket}/${encodePath(path)}`;
}
