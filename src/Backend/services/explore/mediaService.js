import supabase from "../../lib/supabaseClient";
import { photoPreviewCode, uploadSmallCopy } from "../../lib/smallImageCopy";
import { withPreviewCode } from "../../lib/photoPreviewModel";
import { rememberLocalProfilePhoto } from "../../lib/localProfilePhotos.js";
import { smallCopyTarget } from "../../lib/smallImageCopyModel.js";
import { removePublicFiles } from "../../lib/publicMediaStore.js";
import { parsePublicMediaUrl } from "../../lib/publicMediaUrl.js";
import * as tus from "tus-js-client";
import { EXPLORE_MEDIA_BUCKET } from "./constants";
import { optimizeImageFile } from "../marketplace/imageOptimization";
import { apiUrl } from "../../lib/apiUrl";
import { startEarlyUpload, uploadOnce } from "../media/earlyUpload";
import {
  UPLOAD_STALL_MS,
  directUploadWatchdogAction,
  isStoredObjectResponse,
} from "./uploadWatchdog";

// A 15 second clip shrunk on the phone (720p, mediaProfiles "post") is about
// 3 MB, so 10 MB leaves room while keeping storage small. A pick over this is
// shrunk first (in the app) or sent through the trimmer (on the website).
export const MAX_EXPLORE_VIDEO_BYTES = 10 * 1024 * 1024;
const RESUMABLE_UPLOAD_THRESHOLD_BYTES = 6 * 1024 * 1024;
const RESUMABLE_CHUNK_BYTES = 6 * 1024 * 1024;
// No bytes moving for UPLOAD_STALL_MS while the app is on screen means the
// request is stuck (common on iPhones after a network switch or a moment in
// the background). The upload is stopped and continued from the last saved
// chunk. See uploadWatchdog.js for what happens once every byte is sent.
export { UPLOAD_STALL_MS };
// Continuing a stopped upload is retried this many times in a row without new
// progress before the person is asked to post again.
const MAX_RESUMES_WITHOUT_PROGRESS = 5;
const RESUME_DELAYS_MS = [1_000, 3_000, 6_000, 10_000, 15_000];
// Longest wait for the connection or the screen to come back between resumes.
const RESUME_WAIT_LIMIT_MS = 2 * 60 * 1000;

function getFileExtensionFromMime(mimeType, fallback = "bin") {
  const map = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "audio/webm": "webm",
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/ogg": "ogg",
    "audio/wav": "wav",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
  };

  return map[mimeType] || fallback;
}

// Recorders produce headers with parameters, e.g.
// "data:audio/webm;codecs=opus;base64,…", so parse the header by parts.
export function dataUrlToBlob(dataUrl) {
  const value = String(dataUrl || "");
  const comma = value.indexOf(",");
  if (!value.startsWith("data:") || comma < 0) throw new Error("Unable to prepare media for upload.");
  const header = value.slice(5, comma).split(";");
  const isBase64 = header[header.length - 1].toLowerCase() === "base64";
  // Storage matches allowed types on the bare MIME, so drop codec params.
  const mimeType = header[0].trim().toLowerCase() || "application/octet-stream";
  const payload = value.slice(comma + 1);
  const binary = isBase64 ? window.atob(payload) : decodeURIComponent(payload);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new Blob([bytes], { type: mimeType });
}

function isRetryableUploadError(error) {
  const message = String(error?.message || error || "").toLowerCase();
  const status = Number(error?.statusCode || error?.status || 0);
  return !navigator.onLine || !status || status === 408 || status === 429 || status >= 500 ||
    message.includes("load failed") || message.includes("failed to fetch") || message.includes("network request failed") || message.includes("timeout");
}

function uploadDelay(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function getDirectStorageEndpoint() {
  const supabaseUrl = new URL(supabase.supabaseUrl);
  // Only a <ref>.supabase.co project has a <ref>.storage.supabase.co host; a
  // custom domain would point the upload at a host that does not exist.
  if (!supabaseUrl.hostname.endsWith(".supabase.co")) return "";
  const projectId = supabaseUrl.hostname.split(".")[0];
  return `https://${projectId}.storage.supabase.co/storage/v1/upload/resumable`;
}

// The project's regular API host. Used when the direct storage host refuses
// the upload (it answered some iPhones with a bare "400 Bad Request").
function getProjectStorageEndpoint() {
  return `${String(supabase.supabaseUrl).replace(/\/+$/, "")}/storage/v1/upload/resumable`;
}

function isSizeLimitError(error) {
  const message = String(error?.message || error || "").toLowerCase();
  const status = Number(error?.originalResponse?.getStatus?.() || error?.statusCode || error?.status || 0);
  return status === 413 || message.includes("maximum allowed size") || message.includes("entity too large") || message.includes("accepts videos up to");
}

function normalizeUploadError(error, file) {
  const message = String(error?.message || error || "");
  const normalized = message.toLowerCase();
  if (normalized.includes("exceeded the maximum allowed size") || normalized.includes("maximum allowed size") || normalized.includes("entity too large")) {
    const sizeMb = Math.max(1, Math.ceil(Number(file?.size || 0) / (1024 * 1024)));
    return new Error(`This video is ${sizeMb}MB. KunThai accepts videos up to 50MB; trim or compress it and try again.`);
  }
  // A stopped resumable upload keeps its progress: trying again continues it.
  if (error?.code === "UPLOAD_INTERRUPTED") return error;
  // Never show raw upload text: the tus protocol message, an HTML error page,
  // or Safari's wording for "the server did not answer with JSON".
  if (
    normalized.startsWith("tus:") ||
    normalized.includes("<html") ||
    normalized.includes("bad request") ||
    normalized.includes("did not match the expected pattern") ||
    normalized.includes("unexpected token") ||
    normalized.includes("json")
  ) {
    return new Error("The video could not be uploaded. Check your connection and try again.");
  }
  return error instanceof Error ? error : new Error(message || "Unable to upload media.");
}

// Resolves with the storage path the file was saved under. When an earlier
// attempt for the same file stopped part-way, it continues that upload, which
// keeps the earlier attempt's path.
async function uploadMediaFileResumable(file, filePath, options = {}, endpoint = getDirectStorageEndpoint()) {
  const { data, error } = await supabase.auth.getSession();
  const accessToken = data?.session?.access_token;
  if (error || !accessToken) throw error || new Error("Sign in again before uploading this video.");

  let objectName = filePath;
  let bytesSent = 0;
  let lastProgressAt = Date.now();
  let watchdogId = null;
  const markActive = () => { lastProgressAt = Date.now(); };

  await new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      window.clearInterval(watchdogId);
      document.removeEventListener("visibilitychange", markActive);
      callback(value);
    };
    const upload = new tus.Upload(file, {
      endpoint,
      // Mobile connections drop for a while; keep retrying a chunk for about
      // two minutes before giving up (the upload can still be resumed later).
      retryDelays: [0, 1_000, 3_000, 5_000, 10_000, 15_000, 20_000, 30_000, 30_000],
      headers: {
        authorization: `Bearer ${accessToken}`,
        "x-upsert": "false",
      },
      // A long upload can outlive the session token; send the current one.
      onBeforeRequest: async (request) => {
        const { data: current } = await supabase.auth.getSession();
        const token = current?.session?.access_token;
        if (token) request.setHeader("authorization", `Bearer ${token}`);
      },
      // The first request only creates the upload; the data follows in
      // 6 MB chunks. Sending data with the creation request was refused with
      // a plain "400 Bad Request" on some phones.
      uploadDataDuringCreation: false,
      removeFingerprintOnSuccess: true,
      chunkSize: RESUMABLE_CHUNK_BYTES,
      metadata: {
        bucketName: EXPLORE_MEDIA_BUCKET,
        objectName: filePath,
        contentType: file.type || "application/octet-stream",
        cacheControl: "31536000",
      },
      // Once data is flowing, a dropped chunk is retried for about two
      // minutes. While nothing has been sent yet, give up after two retries so
      // the other upload way gets its turn quickly.
      onShouldRetry: (retryError, retryAttempt) => {
        const status = Number(retryError?.originalResponse?.getStatus?.() || 0);
        const retryable = (status < 400 || status >= 500 || status === 409 || status === 423) && navigator.onLine !== false;
        return retryable && (bytesSent > 0 || retryAttempt < 2);
      },
      onError: (uploadError) => {
        if (uploadError && typeof uploadError === "object") uploadError.bytesUploaded = bytesSent;
        finish(reject, uploadError);
      },
      onProgress: (bytesUploaded, bytesTotal) => {
        bytesSent = bytesUploaded;
        markActive();
        options.onProgress?.(bytesUploaded, bytesTotal);
      },
      onChunkComplete: markActive,
      onSuccess: () => finish(resolve),
    });

    // Time in the background does not count as a stall: iOS pauses requests
    // there, and the clock restarts when the app is back on screen.
    document.addEventListener("visibilitychange", markActive);
    watchdogId = window.setInterval(() => {
      if (document.visibilityState === "hidden") {
        markActive();
        return;
      }
      if (Date.now() - lastProgressAt < UPLOAD_STALL_MS) return;
      // abort() without terminating keeps the server copy, so the next
      // attempt continues from the last chunk the server saved.
      Promise.resolve().then(() => upload.abort(false)).catch(() => {});
      const stalled = new Error("The upload stopped moving.");
      stalled.code = "UPLOAD_STALLED";
      stalled.bytesUploaded = bytesSent;
      finish(reject, stalled);
    }, 5_000);

    upload.findPreviousUploads()
      .then((previousUploads) => {
        // Continue an earlier attempt for this same file in this bucket. It
        // keeps that attempt's object name, so the post must use it.
        const previous = previousUploads.find((item) =>
          item?.metadata?.bucketName === EXPLORE_MEDIA_BUCKET &&
          String(item?.metadata?.objectName || "").startsWith(filePath.split("/")[0] + "/"),
        );
        if (previous) {
          objectName = previous.metadata.objectName;
          upload.resumeFromPreviousUpload(previous);
        }
        if (!settled) upload.start();
      })
      .catch((findError) => finish(reject, findError));
  });

  return objectName;
}

// Waits before continuing a stopped upload, and for as long as the phone is
// offline or KunThai is in the background (up to a limit).
export function waitToResume(delayMs, limitMs = RESUME_WAIT_LIMIT_MS) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const ready = () => navigator.onLine !== false && document.visibilityState !== "hidden";
    const check = () => {
      const waited = Date.now() - startedAt;
      if ((waited >= delayMs && ready()) || waited >= limitMs) {
        window.clearInterval(timerId);
        resolve();
      }
    };
    const timerId = window.setInterval(check, 500);
  });
}

// Short code for what went wrong, shown with the error ("ref: T400-D413") and
// kept on the device, so a failed upload can be traced from a screenshot.
function uploadFailureCode(prefix, error) {
  if (error?.code === "FILE_UNREADABLE") return `${prefix}R`;
  if (error?.code === "UPLOAD_STALLED") return `${prefix}S`;
  const response = error?.originalResponse;
  const status = Number(
    (typeof response?.getStatus === "function" ? response.getStatus() : 0) || error?.status || error?.statusCode || 0,
  );
  return `${prefix}${status || 0}`;
}

// The reason inside a tus error ("… response text: {"message":"…"} …").
function tusServerReason(error) {
  const text = String(error?.originalResponse?.getBody?.() || "");
  let reason = "";
  try {
    const body = JSON.parse(text);
    reason = String(body?.message || body?.error || "");
  } catch {
    reason = "";
  }
  return reason.replace(/[^\w ./-]/g, "").slice(0, 80);
}

function rememberUploadFailure(details) {
  try {
    window.localStorage.setItem("kunthai.lastUploadFailure", JSON.stringify({ at: new Date().toISOString(), ...details }));
  } catch {
    // Storage can be unavailable (private mode); the code in the message stays.
  }
}

// The picked video is copied into memory before uploading. On iPhone a file
// picked from Photos is a temporary copy that can disappear while the post is
// being written; reading it now either secures the bytes or tells the person
// to pick the video again instead of failing half-way.
async function secureFileBytes(file) {
  try {
    const bytes = await file.arrayBuffer();
    if (!bytes.byteLength && Number(file.size || 0) > 0) throw new Error("empty read");
    return new File([bytes], file.name || "video", { type: file.type || "", lastModified: file.lastModified || 0 });
  } catch {
    const unreadable = new Error("This video can no longer be read. Pick it again from your gallery and post.");
    unreadable.code = "FILE_UNREADABLE";
    throw unreadable;
  }
}

// After a video post is saved, the server checks the posted file and, if it
// would start slowly (fragmented MP4 from an older app or a browser, or the
// index at the end), rewraps it and points the post at the fast copy
// (api/explore-video-fix). Fire and forget: posting never waits for it or
// fails because of it; a daily job catches anything missed.
export function requestVideoFaststartCheck(postId) {
  if (!postId) return;
  Promise.resolve()
    .then(async () => {
      const { data } = await supabase.auth.getSession();
      const accessToken = data?.session?.access_token;
      if (!accessToken) return;
      await fetch(apiUrl("/api/explore-video-fix"), {
        method: "POST",
        // The token goes in the body: a very large one was refused as a header.
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accessToken, postId }),
      });
    })
    .catch(() => {});
}

// A one-time signed upload URL from KunThai's server (api/explore-upload).
// Storage checks the ticket instead of the person's own token, which it
// refused on some accounts ("Invalid Compact JWS").
async function requestUploadTicket(file, mediaType, preview = "") {
  const { data } = await supabase.auth.getSession();
  const accessToken = data?.session?.access_token;
  if (!accessToken) throw new Error("Sign in again before uploading this video.");
  let response;
  try {
    response = await fetch(apiUrl("/api/explore-upload"), {
      method: "POST",
      // The token goes in the body: a very large one was refused as a header.
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accessToken, mediaType, contentType: file.type || "", size: Number(file.size || 0), preview }),
    });
  } catch {
    throw Object.assign(new Error("Load failed"), { status: 0 });
  }
  const text = await response.text().catch(() => "");
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  // A Supabase ticket carries a token; an R2 one (server switched to R2)
  // carries its own upload link instead.
  if (!response.ok || !body?.ok || !(body?.token || body?.uploadUrl) || !body?.path) {
    throw Object.assign(new Error(String(body?.message || `ticket refused (${response.status})`)), {
      status: Number(response.status || 0),
      ticketCode: String(body?.code || ""),
    });
  }
  return body;
}

// Whether storage already holds this object with all of the file's bytes: the
// upload's own answer can be late or lost (iPhone) while the file is saved.
// `objectPath` is a path in the Supabase bucket, or a file's full address
// (an R2 upload).
async function isObjectStored(objectPath, expectedBytes) {
  try {
    const url = /^https:\/\//i.test(objectPath)
      ? objectPath
      : supabase.storage.from(EXPLORE_MEDIA_BUCKET).getPublicUrl(objectPath)?.data?.publicUrl;
    if (!url) return false;
    const response = await fetch(`${url}${url.includes("?") ? "&" : "?"}v=${Date.now()}`, { method: "HEAD", cache: "no-store" });
    return isStoredObjectResponse(
      { ok: response.ok, status: response.status, contentLength: response.headers.get("content-length") },
      expectedBytes,
    );
  } catch {
    return false;
  }
}

// One-request upload with real progress, used for small videos and when the
// resumable upload cannot start. Reads the answer as text, so an HTML error
// page is reported by its status instead of Safari's "did not match the
// expected pattern".
async function uploadMediaFileDirect(file, filePath, options = {}, ticket = null) {
  let accessToken = "";
  if (!ticket) {
    const { data, error } = await supabase.auth.getSession();
    accessToken = data?.session?.access_token;
    if (error || !accessToken) throw error || new Error("Sign in again before uploading this video.");
  }
  const base = String(supabase.supabaseUrl).replace(/\/+$/, "");
  const objectPath = filePath.split("/").map(encodeURIComponent).join("/");
  const toR2 = Boolean(ticket?.uploadUrl);
  const storedAt = toR2 ? ticket.publicUrl : filePath;
  const target = toR2
    ? ticket.uploadUrl
    : ticket
    ? `${base}/storage/v1/object/upload/sign/${EXPLORE_MEDIA_BUCKET}/${objectPath}?token=${encodeURIComponent(ticket.token)}`
    : `${base}/storage/v1/object/${EXPLORE_MEDIA_BUCKET}/${objectPath}`;

  const totalBytes = Number(file.size || 0);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let lastProgressAt = Date.now();
    let allSentAt = 0;
    let lastVerifyAt = 0;
    let verifying = false;
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      window.clearInterval(watchdogId);
      callback(value);
    };
    const stored = () => {
      options.onProgress?.(totalBytes, totalBytes);
      xhr.abort();
      finish(resolve, filePath);
    };
    const watchdogId = window.setInterval(() => {
      if (document.visibilityState === "hidden") {
        lastProgressAt = Date.now();
        return;
      }
      const action = directUploadWatchdogAction({ now: Date.now(), lastProgressAt, allSentAt, lastVerifyAt, verifying });
      if (action === "verify") {
        verifying = true;
        lastVerifyAt = Date.now();
        isObjectStored(storedAt, totalBytes).then((isStored) => {
          verifying = false;
          if (isStored && !settled) stored();
        });
        return;
      }
      if (action !== "stall") return;
      xhr.abort();
      const stalled = new Error("The upload stopped moving.");
      stalled.code = "UPLOAD_STALLED";
      finish(reject, stalled);
    }, 2_000);

    xhr.open(toR2 ? ticket.method || "PUT" : ticket ? "PUT" : "POST", target);
    if (toR2) {
      // Exactly the signed headers: R2 refuses anything else.
      Object.entries(ticket.headers || {}).forEach(([name, value]) => xhr.setRequestHeader(name, value));
    } else {
      if (accessToken) xhr.setRequestHeader("authorization", `Bearer ${accessToken}`);
      if (supabase.supabaseKey) xhr.setRequestHeader("apikey", supabase.supabaseKey);
      xhr.setRequestHeader("x-upsert", "false");
      xhr.setRequestHeader("cache-control", "max-age=31536000");
      xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
    }
    xhr.upload.onprogress = (event) => {
      lastProgressAt = Date.now();
      if (event.lengthComputable && event.total > 0 && event.loaded >= event.total && !allSentAt) allSentAt = Date.now();
      if (event.lengthComputable) options.onProgress?.(event.loaded, event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        options.onProgress?.(Number(file.size || 0), Number(file.size || 0));
        finish(resolve, filePath);
        return;
      }
      const text = String(xhr.responseText || "");
      let message = "";
      try {
        const body = JSON.parse(text);
        message = String(body?.message || body?.error || "");
      } catch {
        message = "";
      }
      const failed = new Error(message || `upload refused (${xhr.status})`);
      failed.status = Number(xhr.status || 0);
      if (/already exists|duplicate/i.test(message)) {
        finish(resolve, filePath);
        return;
      }
      finish(reject, failed);
    };
    xhr.onerror = () => finish(reject, Object.assign(new Error("Load failed"), { status: 0 }));
    xhr.ontimeout = xhr.onerror;
    xhr.send(file);
  });
}

export async function uploadProfileImage(value, type, userId) {
  if (!(value instanceof Blob)) return uploadMediaDataUrl(value, type, userId);
  // Usually already sent, from when it was picked (startProfileImage).
  const { url, file } = await uploadOnce(value, `explore:${type}`, () => sendProfileImage(value, type, userId));
  rememberLocalProfilePhoto(type, url, file);
  return url;
}

async function sendProfileImage(value, type, userId) {
  const file = await optimizeImageFile(value, profileFor(type));
  return { url: await uploadMediaFile(file, type, userId), file };
}

// A profile or Space picture, sent while the rest is still being filled in.
// type: "profile" | "profile-cover".
export function startProfileImage(value, type) {
  return startEarlyUpload(value, `explore:${type}`, async () => {
    const { data } = await supabase.auth.getSession();
    const userId = data?.session?.user?.id;
    if (!userId) throw new Error("No active session.");
    return sendProfileImage(value, type, userId);
  });
}

// Photo settings per Explore upload kind (mediaProfiles.js); "" for kinds
// that are not photos.
function profileFor(mediaType) {
  if (mediaType === "image") return "post";
  if (mediaType === "profile") return "avatar";
  if (mediaType === "profile-cover") return "cover";
  return "";
}

export async function uploadMediaDataUrl(dataUrl, mediaType, userId) {
  const mediaUrl = String(dataUrl || "");
  const isLocalMediaUrl = mediaUrl.startsWith("data:") || mediaUrl.startsWith("blob:");

  if (!mediaUrl || !isLocalMediaUrl) {
    return dataUrl || "";
  }

  const blob = mediaUrl.startsWith("data:")
    ? dataUrlToBlob(mediaUrl)
    : await fetch(mediaUrl).then((response) => {
        if (!response.ok) throw new Error("Unable to prepare media for upload.");
        return response.blob();
      });
  return uploadMediaFile(blob, mediaType, userId);
}

// Upload with a server ticket. Resolves with the public URL, or with "" when
// this way is not available (the caller then tries the other ways); the
// failure codes are added to `codes`.
async function uploadWithTicket(file, mediaType, options, codes) {
  let ticket;
  try {
    ticket = await requestUploadTicket(file, mediaType, options.previewCode);
  } catch (ticketError) {
    if (ticketError?.ticketCode === "too_large") throw normalizeUploadError(new Error("maximum allowed size"), file);
    codes.push(uploadFailureCode("A", ticketError));
    return { url: "", reason: "" };
  }
  let reason = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await uploadMediaFileDirect(file, ticket.path, options, ticket);
      return { url: ticket.publicUrl || supabase.storage.from(EXPLORE_MEDIA_BUCKET).getPublicUrl(ticket.path)?.data?.publicUrl || "", reason: "" };
    } catch (uploadError) {
      codes.push(uploadFailureCode("S", uploadError));
      if (isSizeLimitError(uploadError)) throw normalizeUploadError(uploadError, file);
      const message = String(uploadError?.message || "");
      if (uploadError?.status && !/^upload refused/.test(message)) reason = message.replace(/[^\w ./-]/g, "").slice(0, 80);
      const status = Number(uploadError?.status || 0);
      // The file may be saved even though its answer never came back.
      if (await isObjectStored(ticket.uploadUrl ? ticket.publicUrl : ticket.path, Number(file.size || 0))) {
        return { url: ticket.publicUrl || supabase.storage.from(EXPLORE_MEDIA_BUCKET).getPublicUrl(ticket.path)?.data?.publicUrl || "", reason: "" };
      }
      const retryable = !status || status === 408 || status === 429 || status >= 500 || uploadError?.code === "UPLOAD_STALLED";
      if (!retryable || attempt === 2) break;
      options.onProgress?.(0, Number(file.size || 0));
      options.onResume?.(attempt + 1);
      await waitToResume(RESUME_DELAYS_MS[attempt]);
    }
  }
  options.onProgress?.(0, Number(file.size || 0));
  return { url: "", reason };
}

// Videos: a server ticket first; then the resumable upload for anything over
// 6 MB (continues after drops and stalls), and the one-request upload for
// small videos or when the resumable one cannot start at all.
async function uploadVideoFile(file, filePath, options = {}) {
  const codes = [];
  let serverReason = "";
  const publicUrl = (savedPath) => supabase.storage.from(EXPLORE_MEDIA_BUCKET).getPublicUrl(savedPath)?.data?.publicUrl || "";
  const fail = (error) => {
    rememberUploadFailure({ codes, size: Number(file.size || 0), type: file.type || "", message: String(error?.message || "") });
    if (isSizeLimitError(error)) throw normalizeUploadError(error, file);
    if (error?.code === "UPLOAD_INTERRUPTED" || error?.code === "FILE_UNREADABLE") throw error;
    const reason = serverReason ? ` ${serverReason}` : "";
    const friendly = new Error(`The video could not be uploaded (ref: ${codes.join("-")}${reason}). Check your connection and try again.`);
    friendly.code = "UPLOAD_FAILED";
    throw friendly;
  };

  const viaTicket = await uploadWithTicket(file, "video", options, codes);
  if (viaTicket.url) return viaTicket.url;
  serverReason = viaTicket.reason;

  if (Number(file.size || 0) > RESUMABLE_UPLOAD_THRESHOLD_BYTES) {
    for (const endpoint of [getDirectStorageEndpoint(), getProjectStorageEndpoint()].filter(Boolean)) {
      let resumesWithoutProgress = 0;
      let furthestBytes = 0;
      let movedOn = false;
      while (!movedOn) {
        try {
          return publicUrl(await uploadMediaFileResumable(file, filePath, options, endpoint));
        } catch (resumableError) {
          if (isSizeLimitError(resumableError)) fail(resumableError);
          const bytesUploaded = Number(resumableError?.bytesUploaded || 0);
          const interrupted = bytesUploaded > 0 || (resumableError?.code === "UPLOAD_STALLED" && furthestBytes > 0);
          if (!interrupted) {
            codes.push(uploadFailureCode("T", resumableError));
            if (!serverReason) serverReason = tusServerReason(resumableError);
            options.onProgress?.(0, Number(file.size || 0));
            movedOn = true;
            continue;
          }
          // Part of the video is already up: keep it and continue on this
          // same host from the last saved chunk.
          if (bytesUploaded > furthestBytes) {
            furthestBytes = bytesUploaded;
            resumesWithoutProgress = 0;
          }
          if (resumesWithoutProgress >= MAX_RESUMES_WITHOUT_PROGRESS) {
            codes.push(uploadFailureCode("T", resumableError));
            const stopped = new Error("The upload was interrupted. Check your connection and post again; it continues where it stopped.");
            stopped.code = "UPLOAD_INTERRUPTED";
            fail(stopped);
          }
          options.onResume?.(resumesWithoutProgress + 1);
          await waitToResume(RESUME_DELAYS_MS[Math.min(resumesWithoutProgress, RESUME_DELAYS_MS.length - 1)]);
          resumesWithoutProgress += 1;
        }
      }
    }
  }

  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return publicUrl(await uploadMediaFileDirect(file, filePath, options));
    } catch (directError) {
      lastError = directError;
      codes.push(uploadFailureCode("D", directError));
      // The storage server's own reason (e.g. "mime type … is not supported").
      const message = String(directError?.message || "");
      if (directError?.status && !/^upload refused/.test(message)) serverReason = message.replace(/[^\w ./-]/g, "").slice(0, 80);
      if (isSizeLimitError(directError)) break;
      const status = Number(directError?.status || 0);
      const retryable = !status || status === 408 || status === 429 || status >= 500 || directError?.code === "UPLOAD_STALLED";
      if (!retryable || attempt === 2) break;
      options.onProgress?.(0, Number(file.size || 0));
      await waitToResume(RESUME_DELAYS_MS[attempt]);
    }
  }
  return fail(lastError);
}

export async function uploadMediaFile(file, mediaType, userId, options = {}) {
  if (!file) {
    return "";
  }

  // Every screen should hand over a photo already sized for display
  // (optimizeImageFile); this catches one that does not, so no full-size
  // phone photo (~32 MB once decoded) reaches the feed again. A file already
  // optimized passes straight through.
  if (profileFor(mediaType)) file = await optimizeImageFile(file, profileFor(mediaType));

  const fallback = mediaType === "image" || mediaType === "profile" ? "jpg" : mediaType === "video" ? "mp4" : "webm";
  const extension = getFileExtensionFromMime(file.type, fallback);
  const previewCode = await photoPreviewCode(file);
  const filePath = withPreviewCode(`${userId}/${mediaType}-${Date.now()}.${extension}`, previewCode);

  if (mediaType === "video" && Number(file.size || 0) > MAX_EXPLORE_VIDEO_BYTES) {
    throw normalizeUploadError(new Error("The object exceeded the maximum allowed size"), file);
  }

  if (mediaType === "video") {
    return uploadVideoFile(await secureFileBytes(file), filePath, options);
  }

  const viaTicket = await uploadWithTicket(file, mediaType, { ...options, previewCode }, []);
  if (viaTicket.url) {
    const target = smallCopyTarget(viaTicket.url);
    if (target) uploadSmallCopy(target.bucket, target.path, file, viaTicket.url);
    return viaTicket.url;
  }

  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const { error } = await supabase.storage.from(EXPLORE_MEDIA_BUCKET).upload(filePath, file, {
        cacheControl: "31536000",
        upsert: false,
        contentType: file.type || undefined,
      });

      if (!error) {
        lastError = null;
        uploadSmallCopy(EXPLORE_MEDIA_BUCKET, filePath, file, "");
        break;
      }
      const errorMessage = String(error.message || "").toLowerCase();
      if (errorMessage.includes("already exists") || errorMessage.includes("duplicate")) {
        lastError = null;
        break;
      }
      if (errorMessage.includes("bucket")) throw new Error("Explore media bucket is not installed yet.");
      lastError = error;
    } catch (error) {
      lastError = error;
    }

    if (!isRetryableUploadError(lastError) || attempt === 2) break;
    await uploadDelay(800 * (attempt + 1));
  }

  if (lastError) throw normalizeUploadError(lastError, file);

  const { data } = supabase.storage.from(EXPLORE_MEDIA_BUCKET).getPublicUrl(filePath);
  return data?.publicUrl || "";
}

export async function removeUploadedMediaUrl(mediaUrl) {
  // A file on R2: deleted through the server (own folder only).
  const parsed = parsePublicMediaUrl(mediaUrl);
  if (parsed?.provider === "r2") {
    if (parsed.bucket === EXPLORE_MEDIA_BUCKET) await removePublicFiles([mediaUrl], { throwOnError: true });
    return;
  }
  try {
    const url = new URL(String(mediaUrl || ""));
    const pathPrefix = `/storage/v1/object/public/${EXPLORE_MEDIA_BUCKET}/`;

    if (!url.pathname.startsWith(pathPrefix)) {
      return;
    }

    const filePath = decodeURIComponent(url.pathname.slice(pathPrefix.length));
    if (!filePath) {
      return;
    }

    const { error } = await supabase.storage.from(EXPLORE_MEDIA_BUCKET).remove([filePath]);
    if (error) {
      throw error;
    }
  } catch (error) {
    if (error instanceof TypeError) {
      return;
    }

    throw error;
  }
}
