import { canCompressVideosNatively, compressVideoForUpload } from "./nativeVideoCompression";
import { canTrimVideos, trimVideoFile } from "./videoTrimService";

// Prepares a picked video's chosen part for upload in the app.
//
// The phone's own converter goes first (nativeVideoCompression.js): it cuts
// the part and shrinks it in a few seconds. Should that fail and leave a
// video too heavy to post, the part is cut here in the page instead, the way
// the website does it (videoTrimService.js): slower, as it plays the part
// through once, but the app is then never worse off than the website, where
// the same video trims and posts.

const LOAD_TIMEOUT_MS = 12_000;

function loadHiddenVideo(file) {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    const release = () => {
      video.removeAttribute("src");
      video.load();
      video.remove();
      URL.revokeObjectURL(url);
    };
    const timer = window.setTimeout(() => {
      release();
      reject(new Error("Video could not be opened."));
    }, LOAD_TIMEOUT_MS);
    video.playsInline = true;
    video.preload = "auto";
    // On the page (some phones only decode a video that is), but not seen.
    video.style.cssText = "position:fixed;left:0;bottom:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1";
    video.onloadedmetadata = () => {
      window.clearTimeout(timer);
      resolve({ video, release });
    };
    video.onerror = () => {
      window.clearTimeout(timer);
      release();
      reject(new Error("Video could not be opened."));
    };
    video.src = url;
    document.body.appendChild(video);
  });
}

async function trimInPage(file, { trimStart, trimEnd, maxBytes, onProgress }) {
  const { video, release } = await loadHiddenVideo(file);
  try {
    const start = Math.max(0, Number(trimStart) || 0);
    const end = Number.isFinite(Number(trimEnd)) && Number(trimEnd) > start ? Number(trimEnd) : Number(video.duration) || start;
    return await trimVideoFile(file, {
      video,
      startSeconds: start,
      endSeconds: end,
      maxSeconds: Math.max(0.5, end - start),
      maxBytes,
      onProgress,
    });
  } finally {
    release();
  }
}

/**
 * Same result shape as compressVideoForUpload. `file` is the original only
 * when nothing could be done with it.
 */
export async function prepareClipForUpload(file, { trimStart = 0, trimEnd = null, maxBytes = Infinity, onProgress, profile } = {}) {
  const prepared = await compressVideoForUpload(file, { trimStart, trimEnd, maxBytes, onProgress, profile });
  const stillTooHeavy = !prepared.compressed && Number(prepared.file?.size || 0) > maxBytes;
  if (!stillTooHeavy || !canCompressVideosNatively() || !canTrimVideos()) return prepared;
  try {
    const trimmed = await trimInPage(file, { trimStart, trimEnd, maxBytes, onProgress });
    // "copy": nothing was cut, so it is the same heavy file.
    if (trimmed.strategy === "copy") return prepared;
    return { file: trimmed.file, compressed: true, trimmed: true, durationSeconds: trimmed.durationSeconds, viaPage: true };
  } catch (error) {
    return { ...prepared, error: [prepared.error, String(error?.message || error || "")].filter(Boolean).join(" / ") };
  }
}
