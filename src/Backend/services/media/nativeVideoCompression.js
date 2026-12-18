import { Capacitor, registerPlugin } from "@capacitor/core";
import { readMp4Layout } from "./mp4Layout.js";
import { videoSettings } from "./mediaProfiles.js";

// Kept in the phone's own log, so a video that would not prepare can be
// looked into afterwards.
function notePrep(name, note) {
  // Loaded when needed: the log is optional and belongs to the app, not to
  // this module's own logic.
  import("../lifecycleAudit")
    .then(({ recordLifecycle }) => recordLifecycle("video-prep", name, String(note || "").slice(0, 300)))
    .catch(() => {});
}

// Before a video is uploaded (Explore Swip/UrFeed, UrMall), the KunThai app
// compresses it on the phone: only the chosen trim window, H.264/AAC MP4, at
// the upload place's size and bitrate (mediaProfiles.js: 720p at ~1.5 Mbps
// for posts, ~1.2 Mbps for UrMall), index at the front (faststart). That
// looks the same as the camera original on a phone screen but is a fraction
// of the size, so it starts at once and streams without stalls. Android may
// raise a low target to its own minimum quality: a Galaxy A06 encodes 720p at
// ~2.5 Mbps whatever lower rate is asked (a 10 s, 25 MB camera clip became
// 3.7 MB; the old 1080p setting made 8 MB).
// Native code: ios/App/App/VideoCompressionPlugin.swift and
// android/app/src/main/java/app/kunthai/mobile/KunThaiVideoPlugin.java.
//
// Never blocks an upload: in a browser, an older app build, or on any failure
// the original file is uploaded exactly as before.
//
// A file that is not already faststart (fragmented MediaRecorder output,
// index at the end) is always re-encoded, even when it is light enough to
// skip: those files take seconds to start in Swip on Android.

const KunThaiVideo = registerPlugin("KunThaiVideo");

const CHUNK_BYTES = 3 * 1024 * 1024;

export function canCompressVideosNatively() {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("KunThaiVideo");
  } catch {
    return false;
  }
}

function readChunkAsBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = String(reader.result || "");
      resolve(value.slice(value.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error || new Error("Video could not be read."));
    reader.readAsDataURL(blob);
  });
}

function mp4Name(name = "") {
  const base = String(name || "video").replace(/\.[a-z0-9]+$/i, "") || "video";
  return `${base}.mp4`;
}

/**
 * Whether the phone must re-encode `file` even when it is light enough to
 * upload as-is: anything not known to be a faststart MP4/MOV.
 */
export async function needsFaststartRewrite(file) {
  try {
    return (await readMp4Layout(file)).layout !== "faststart";
  } catch {
    return true;
  }
}

/**
 * Whether the compressed output should be uploaded instead of the original.
 * A forced rewrite is kept even when slightly bigger: it starts at once.
 */
export function shouldUseCompressedOutput({ outputBytes, originalBytes, trimmed, forced, maxBytes = Infinity }) {
  if (!outputBytes) return false;
  if (outputBytes > maxBytes) return false;
  if (trimmed || forced) return true;
  return outputBytes < originalBytes;
}

/**
 * Compresses `file` for upload. Resolves
 * { file, compressed, trimmed, durationSeconds } — `file` is the original when
 * nothing was done. `trimmed`: the file now holds only trimStart..trimEnd, so
 * that window must no longer be applied when playing it.
 */
export async function compressVideoForUpload(file, { trimStart = 0, trimEnd = null, onProgress, maxBytes = Infinity, profile = "default" } = {}) {
  if (!file || !canCompressVideosNatively()) return { file, compressed: false, trimmed: false };
  const force = await needsFaststartRewrite(file);

  let listener = null;
  let outputPath = "";
  try {
    // Android: the video the file picker returned is read where it is (no
    // copy). Otherwise it is copied into the app: the first 20% of progress.
    let id = "";
    try {
      // Native method "usePicked" (not a React hook; named lookup keeps the
      // hooks lint rule from mistaking it for one).
      id = (await KunThaiVideo["usePicked"]({ name: file.name || "", size: file.size }))?.id || "";
    } catch {
      id = "";
    }
    if (!id) {
      ({ id } = await KunThaiVideo.beginFile({ name: file.name || "video.mp4" }));
      for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
        const data = await readChunkAsBase64(file.slice(offset, offset + CHUNK_BYTES));
        await KunThaiVideo.appendFile({ id, data });
        onProgress?.(Math.min(0.2, ((offset + CHUNK_BYTES) / Math.max(file.size, 1)) * 0.2));
      }
    }
    onProgress?.(0.2);

    listener = await KunThaiVideo.addListener("progress", (event) => {
      if (event?.id === id) onProgress?.(0.2 + 0.8 * Math.max(0, Math.min(1, Number(event.progress) || 0)));
    });

    const start = Math.max(0, Number(trimStart) || 0);
    const end = Number(trimEnd);
    const settings = videoSettings(profile);
    const result = await KunThaiVideo.compress({
      id,
      startSeconds: start,
      ...(Number.isFinite(end) && end > start ? { endSeconds: end } : {}),
      maxShortSide: settings.maxShortSide,
      videoBitrate: settings.bitrate,
      force,
    });

    if (result?.skipped || !result?.path) {
      onProgress?.(1);
      return { file, compressed: false, trimmed: false };
    }

    outputPath = result.path;
    if (result.fallback) notePrep("fallback", `${Math.round(file.size / 1048576)} MB in: ${result.firstError || ""}`);
    // On the iPhone the app answers a plain request for a video file with
    // no status at all, which reads as a failure: every prepared clip was
    // thrown away here and the full original uploaded instead. Asked for as
    // a byte range, the same file comes back as a proper answer.
    const onIphone = Capacitor.getPlatform() === "ios";
    const response = await fetch(Capacitor.convertFileSrc(outputPath), onIphone ? { headers: { Range: "bytes=0-" } } : undefined);
    if (!response.ok && response.status !== 0) throw new Error("Compressed video could not be read.");
    const blob = await response.blob();
    if (!blob.size) throw new Error("Compressed video could not be read.");
    if (Number(result.bytes) > 0 && blob.size !== Number(result.bytes)) {
      throw new Error(`Compressed video was read short (${blob.size} of ${result.bytes} bytes).`);
    }
    // Never upload something bigger than what was picked, unless it had to
    // be rewritten to start at once.
    if (!shouldUseCompressedOutput({
      outputBytes: blob.size,
      originalBytes: file.size,
      trimmed: Boolean(result.trimmed),
      forced: force,
      maxBytes,
    })) {
      notePrep("not-used", `${Math.round(blob.size / 1048576)} MB out of ${Math.round(file.size / 1048576)} MB in`);
      return { file, compressed: false, trimmed: false, outputBytes: blob.size };
    }
    onProgress?.(1);
    return {
      file: new File([blob], mp4Name(file.name), { type: "video/mp4", lastModified: Date.now() }),
      compressed: true,
      trimmed: Boolean(result.trimmed),
      durationSeconds: Number(result.durationSeconds) || null,
    };
  } catch (error) {
    // `error`: why the phone could not prepare it, for the post card.
    notePrep("failed", `${Math.round((file?.size || 0) / 1048576)} MB in: ${error?.message || error || ""}`);
    return { file, compressed: false, trimmed: false, error: String(error?.message || error || "") };
  } finally {
    listener?.remove?.();
    if (outputPath) KunThaiVideo.deleteFile({ path: outputPath }).catch(() => {});
  }
}

/**
 * Same, shaped for the upload services: the file to upload and the trim window
 * still to apply when playing it (null when the file is already just the clip).
 */
export async function prepareVideoForUpload(file, { trimStart = null, trimEnd = null, onProgress, maxBytes, profile } = {}) {
  const hasWindow = trimEnd != null && Number.isFinite(Number(trimEnd));
  const result = await compressVideoForUpload(file, {
    trimStart: hasWindow ? Number(trimStart) || 0 : 0,
    trimEnd: hasWindow ? Number(trimEnd) : null,
    onProgress,
    maxBytes,
    profile,
  });
  if (result.compressed && result.trimmed) {
    return { file: result.file, trimStart: null, trimEnd: null, compressed: true, durationSeconds: result.durationSeconds };
  }
  return { file: result.file, trimStart, trimEnd, compressed: result.compressed, durationSeconds: result.durationSeconds };
}
