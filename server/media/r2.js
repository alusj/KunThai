// Cloudflare R2 for KunThai's public media (2026-12-29).
//
// R2 speaks the S3 API. This file signs requests with AWS Signature V4
// (node:crypto only, no SDK) so the server can:
//   - hand the app a short-lived upload link (presigned PUT) for one file,
//   - delete files, and write the server's own files (video speed fix).
// The keys stay on the server (Vercel environment). The app never sees them.
//
// Switch: R2 is used only when MEDIA_STORAGE_PROVIDER=r2 and every R2 setting
// is present. Otherwise r2Config() returns null and callers keep using
// Supabase Storage exactly as before.
//
//   MEDIA_STORAGE_PROVIDER  "r2" turns it on (anything else: Supabase)
//   R2_ACCOUNT_ID           Cloudflare account id
//   R2_ACCESS_KEY_ID        R2 API token's access key id
//   R2_SECRET_ACCESS_KEY    R2 API token's secret
//   R2_BUCKET               bucket name (default kunthai-public-media)
//   MEDIA_PUBLIC_BASE_URL   public address of the bucket, e.g. https://media.kunthai.app

import { createHash, createHmac } from "node:crypto";

import { normalizeBase } from "../../src/Backend/lib/publicMediaUrl.js";

export const DEFAULT_R2_BUCKET = "kunthai-public-media";
export const UPLOAD_LINK_SECONDS = 15 * 60;
export const PUBLIC_CACHE_CONTROL = "public, max-age=31536000, immutable";
const EMPTY_HASH = createHash("sha256").update("").digest("hex");

// `requireSwitch: false` is for files already on R2 (the server's video fix
// and deletes keep working on them even while new uploads go to Supabase).
export function r2Config(env = process.env, { requireSwitch = true } = {}) {
  if (requireSwitch && String(env.MEDIA_STORAGE_PROVIDER || "").trim().toLowerCase() !== "r2") return null;
  const accountId = String(env.R2_ACCOUNT_ID || "").trim();
  const accessKeyId = String(env.R2_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = String(env.R2_SECRET_ACCESS_KEY || "").trim();
  const publicBase = normalizeBase(env.MEDIA_PUBLIC_BASE_URL);
  if (!/^[a-f0-9]{32}$/i.test(accountId) || !accessKeyId || !secretAccessKey || !/^https:\/\/[^/]+$/i.test(publicBase)) return null;
  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket: String(env.R2_BUCKET || DEFAULT_R2_BUCKET).trim(),
    publicBase,
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    region: "auto",
  };
}

// ---------------------------------------------------------------------------
// Signature V4
// ---------------------------------------------------------------------------

const sha256Hex = (data) => createHash("sha256").update(data).digest("hex");
const hmac = (key, data) => createHmac("sha256", key).update(data).digest();

// RFC 3986 encoding as S3 wants it ("/" kept in paths).
export function uriEncode(value, keepSlash = false) {
  return encodeURIComponent(String(value))
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%2F/g, keepSlash ? "/" : "%2F");
}

function amzDates(now) {
  const iso = new Date(now).toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function signingKey(secret, dateStamp, region, service) {
  const kDate = hmac(`AWS4${secret}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  return hmac(kService, "aws4_request");
}

function canonicalQuery(params) {
  return Object.keys(params)
    .sort()
    .map((key) => `${uriEncode(key)}=${uriEncode(params[key])}`)
    .join("&");
}

function canonicalHeaders(headers) {
  const entries = Object.entries(headers).map(([key, value]) => [key.toLowerCase(), String(value).trim().replace(/\s+/g, " ")]);
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    text: entries.map(([key, value]) => `${key}:${value}\n`).join(""),
    signed: entries.map(([key]) => key).join(";"),
  };
}

function signature({ secretAccessKey, region, service = "s3", dateStamp, amzDate, method, path, query, headers, payloadHash }) {
  const { text, signed } = canonicalHeaders(headers);
  const canonicalRequest = [method, path, canonicalQuery(query), text, signed, payloadHash].join("\n");
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  return {
    signature: createHmac("sha256", signingKey(secretAccessKey, dateStamp, region, service)).update(stringToSign).digest("hex"),
    signedHeaders: signed,
    scope,
  };
}

/**
 * A presigned URL. `headers` must include host; every header listed is part
 * of the signature and must be sent exactly as given.
 */
export function presignUrl({ accessKeyId, secretAccessKey, region, method, url, headers, expires, now = Date.now(), service = "s3" }) {
  const target = new URL(url);
  const { amzDate, dateStamp } = amzDates(now);
  const { signed } = canonicalHeaders(headers);
  const query = {
    ...Object.fromEntries(target.searchParams),
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${accessKeyId}/${dateStamp}/${region}/${service}/aws4_request`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(expires),
    "X-Amz-SignedHeaders": signed,
  };
  const result = signature({
    secretAccessKey,
    region,
    service,
    dateStamp,
    amzDate,
    method,
    path: target.pathname,
    query,
    headers,
    payloadHash: "UNSIGNED-PAYLOAD",
  });
  return `${target.origin}${target.pathname}?${canonicalQuery({ ...query, "X-Amz-Signature": result.signature })}`;
}

/** Headers (with Authorization) for a request signed in its headers. */
export function signHeaders({ accessKeyId, secretAccessKey, region, method, url, headers = {}, payloadHash = EMPTY_HASH, now = Date.now(), service = "s3" }) {
  const target = new URL(url);
  const { amzDate, dateStamp } = amzDates(now);
  const all = { ...headers, host: target.host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate };
  const result = signature({
    secretAccessKey,
    region,
    service,
    dateStamp,
    amzDate,
    method,
    path: target.pathname,
    query: Object.fromEntries(target.searchParams),
    headers: all,
    payloadHash,
  });
  const { host, ...sent } = all;
  void host;
  return {
    ...sent,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${result.scope}, SignedHeaders=${result.signedHeaders}, Signature=${result.signature}`,
  };
}

// ---------------------------------------------------------------------------
// R2 operations
// ---------------------------------------------------------------------------

function objectUrl(config, key) {
  return `${config.endpoint}/${uriEncode(config.bucket)}/${uriEncode(key, true)}`;
}

/**
 * A one-file upload link. The app must PUT with exactly `headers` (the size
 * is part of the signature, so a bigger file is refused by R2 itself).
 */
export function presignUpload(config, key, { contentType, size, expires = UPLOAD_LINK_SECONDS, now = Date.now() }) {
  const url = objectUrl(config, key);
  const sent = { "content-type": contentType, "cache-control": PUBLIC_CACHE_CONTROL };
  const uploadUrl = presignUrl({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    region: config.region,
    method: "PUT",
    url,
    headers: { host: new URL(url).host, "content-length": String(size), ...sent },
    expires,
    now,
  });
  return { method: "PUT", uploadUrl, headers: { "Content-Type": contentType, "Cache-Control": PUBLIC_CACHE_CONTROL }, expiresIn: expires };
}

async function r2Request(config, method, key, { body, contentType, fetchImpl = fetch } = {}) {
  const url = objectUrl(config, key);
  const payloadHash = body ? sha256Hex(body) : EMPTY_HASH;
  const extra = body ? { "content-type": contentType || "application/octet-stream", "cache-control": PUBLIC_CACHE_CONTROL } : {};
  const headers = signHeaders({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    region: config.region,
    method,
    url,
    headers: extra,
    payloadHash,
  });
  return fetchImpl(url, { method, headers, body });
}

/** Writes a file from the server. */
export async function putObject(config, key, body, contentType, options = {}) {
  const response = await r2Request(config, "PUT", key, { ...options, body, contentType });
  if (!response.ok) throw new Error(`R2 upload ${response.status}`);
}

/** Deletes files; a file that is already gone counts as deleted. */
export async function deleteObjects(config, keys, options = {}) {
  const failed = [];
  for (const key of keys) {
    const response = await r2Request(config, "DELETE", key, options).catch(() => null);
    if (!response || !(response.ok || response.status === 404)) failed.push(key);
  }
  return { deleted: keys.length - failed.length, failed };
}

/** Size in bytes of a stored file, or 0 when it is not there. */
export async function headObject(config, key, options = {}) {
  const response = await r2Request(config, "HEAD", key, options).catch(() => null);
  if (!response?.ok) return 0;
  return Number(response.headers.get("content-length") || 0);
}
