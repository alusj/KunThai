// Saving and deleting KunThai's public photos and videos (2026-12-29).
//
// One place for every screen that writes to the public buckets
// (explore-media, marketplace-business-media, transport-public-media).
//
// Where files go is decided by the server (/api/media, see
// server/media/r2.js): while R2 is switched off it answers "supabase" and
// uploads go to Supabase Storage exactly as before. Switched on, the server
// hands out a short-lived upload link for R2 and the file is sent there; the
// R2 keys never reach the app. If R2 cannot be reached, the upload falls back
// to Supabase so nobody is stuck.
//
// Deletes go to wherever each file lives: Supabase addresses are deleted
// with Supabase (the person's own folder, as before); R2 addresses through
// the server, which checks the folder is theirs.

import supabase from "./supabaseClient";
import { apiUrl } from "./apiUrl.js";
import { parsePublicMediaUrl } from "./publicMediaUrl.js";
import { smallCopyPath, SMALL_COPY_SUFFIX } from "./smallImageCopyModel.js";

const PROVIDER_TTL_MS = 10 * 60 * 1000;
let providerCache = { value: "", at: 0, pending: null };

async function accessToken() {
  const { data } = await supabase.auth.getSession();
  return data?.session?.access_token || "";
}

async function postMedia(body) {
  const token = await accessToken();
  if (!token) throw Object.assign(new Error("Sign in again to continue."), { status: 401 });
  const response = await fetch(apiUrl("/api/media"), {
    method: "POST",
    // The token goes in the body: a very large one was refused as a header.
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, accessToken: token }),
  });
  const text = await response.text().catch(() => "");
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  if (!response.ok || !json?.ok) {
    throw Object.assign(new Error(String(json?.message || `media request refused (${response.status})`)), {
      status: response.status,
      code: String(json?.code || ""),
    });
  }
  return json;
}

/** "r2" or "supabase"; asked of the server at most every 10 minutes. */
export async function publicMediaProvider() {
  const now = Date.now();
  if (providerCache.value && now - providerCache.at < PROVIDER_TTL_MS) return providerCache.value;
  if (providerCache.pending) return providerCache.pending;
  providerCache.pending = fetch(apiUrl("/api/media"), { method: "GET", cache: "no-store" })
    .then((response) => (response.ok ? response.json() : null))
    .then((json) => (json?.provider === "r2" ? "r2" : "supabase"))
    .catch(() => "supabase")
    .then((value) => {
      providerCache = { value, at: Date.now(), pending: null };
      return value;
    });
  return providerCache.pending;
}

// PUT to an R2 upload link, with progress. Resolves when R2 has the file.
export function putToUploadLink(link, file, { onProgress, timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(link.method || "PUT", link.uploadUrl);
    xhr.timeout = timeoutMs;
    Object.entries(link.headers || {}).forEach(([name, value]) => xhr.setRequestHeader(name, value));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded, event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(Object.assign(new Error(`upload refused (${xhr.status})`), { status: xhr.status }));
    };
    xhr.onerror = () => reject(Object.assign(new Error("Load failed"), { status: 0 }));
    xhr.ontimeout = () => reject(Object.assign(new Error("Upload timed out"), { status: 0, code: "UPLOAD_STALLED" }));
    xhr.send(file);
  });
}

async function uploadToSupabase(bucket, path, file, { cacheControl = "31536000", contentType, upsert = false } = {}) {
  const { error } = await supabase.storage.from(bucket).upload(path, file, {
    cacheControl,
    contentType: contentType || file.type || undefined,
    upsert,
  });
  if (error) throw error;
  return supabase.storage.from(bucket).getPublicUrl(path)?.data?.publicUrl || "";
}

/**
 * Saves `file` at `path` in a public bucket and resolves with its public
 * address. Options as Supabase's upload (cacheControl, contentType, upsert)
 * plus onProgress. Throws Supabase's error object when Supabase refuses, so
 * callers keep their existing messages.
 */
export async function uploadPublicFile(bucket, path, file, options = {}) {
  // options.provider pins where it goes (a small copy follows its original).
  const provider = options.provider || (await publicMediaProvider());
  if (provider === "r2") {
    try {
      const contentType = options.contentType || file.type || (path.endsWith(SMALL_COPY_SUFFIX) ? "image/jpeg" : "application/octet-stream");
      const link = await postMedia({ action: "upload", bucket, path, contentType, size: Number(file.size || 0) });
      await putToUploadLink(link, file, { onProgress: options.onProgress });
      if (link.publicUrl) return link.publicUrl;
    } catch (error) {
      if (options.provider === "r2") throw error;
      // A file the rules refuse is refused on Supabase too: say so now.
      if (error?.code === "too_large" || error?.code === "bad_content_type" || error?.code === "private_folder") throw error;
      // Anything else (R2 or the network): fall back to Supabase below.
    }
  }
  return uploadToSupabase(bucket, path, file, options);
}

/**
 * Deletes public files by their addresses. On Supabase a photo's small copy
 * goes too only with `withSmallCopies` (as each screen did before); on R2 the
 * server always removes it. Files not in a public bucket are ignored. Never throws unless
 * `options.throwOnError` is set.
 */
export async function removePublicFiles(urls = [], options = {}) {
  const supabaseByBucket = new Map();
  const r2Urls = [];
  for (const url of urls) {
    const parsed = parsePublicMediaUrl(url);
    if (!parsed) continue;
    if (parsed.provider === "r2") {
      r2Urls.push(String(url));
      continue;
    }
    const paths = supabaseByBucket.get(parsed.bucket) || new Set();
    paths.add(parsed.path);
    if (options.withSmallCopies && !parsed.path.endsWith(SMALL_COPY_SUFFIX)) paths.add(smallCopyPath(parsed.path));
    supabaseByBucket.set(parsed.bucket, paths);
  }
  const errors = [];
  for (const [bucket, paths] of supabaseByBucket) {
    const list = [...paths];
    for (let index = 0; index < list.length; index += 100) {
      const { error } = await supabase.storage.from(bucket).remove(list.slice(index, index + 100)).catch((caught) => ({ error: caught }));
      if (error) errors.push(error);
    }
  }
  for (let index = 0; index < r2Urls.length; index += 100) {
    await postMedia({ action: "delete", urls: r2Urls.slice(index, index + 100) }).catch((error) => errors.push(error));
  }
  if (errors.length && options.throwOnError) throw errors[0];
  return { failed: errors.length };
}
