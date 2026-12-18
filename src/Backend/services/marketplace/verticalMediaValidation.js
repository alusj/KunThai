import { canCompressVideosNatively } from "../media/nativeVideoCompression";

export const MAX_VERTICAL_VIDEO_BYTES = 50 * 1024 * 1024;
export const MAX_VERTICAL_VIDEO_SECONDS = 10;
export const REQUIRED_EXTRA_IMAGE_COUNT = 5;
export const MAX_EXTRA_IMAGE_COUNT = 6;

export function createEmptyVerticalMedia() {
  return { coverImageFile: null, extraImageFiles: [], videoFile: null, videoDuration: 0, videoTrimStart: null, videoTrimEnd: null };
}

export function formatFileSize(bytes = 0) {
  const size = Number(bytes || 0);
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function readVideoDuration(file) {
  if (!file || typeof document === "undefined") return Promise.resolve(0);
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    const objectUrl = URL.createObjectURL(file);
    const cleanup = () => URL.revokeObjectURL(objectUrl);
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      const duration = Number(video.duration || 0);
      cleanup();
      resolve(duration);
    };
    video.onerror = () => {
      cleanup();
      reject(new Error("We could not read this video's duration. Choose another video."));
    };
    video.src = objectUrl;
  });
}

// `range` (instant trim): only trimStart..trimEnd of the file is the clip, so
// that window is what must fit, not the whole original.
export async function validateVerticalVideo(file, range = null) {
  if (!file) throw new Error("Add one video before publishing.");
  // In the app, a chosen part of a heavy original is cut and shrunk by the
  // phone before upload; what it makes is checked then (the upload).
  const phoneCutsIt = Number(range?.trimEnd) > 0 && canCompressVideosNatively();
  if (!phoneCutsIt && file.size >= MAX_VERTICAL_VIDEO_BYTES) {
    const error = new Error(`Your video is ${formatFileSize(file.size)}. We can only accept videos less than 50 MB. Please compress it and try again.`);
    error.code = "VIDEO_TOO_LARGE";
    error.fileSize = file.size;
    throw error;
  }
  const trimEnd = Number(range?.trimEnd);
  const duration = Number.isFinite(trimEnd) && trimEnd > 0
    ? Math.max(0, trimEnd - Math.max(0, Number(range.trimStart) || 0))
    : await readVideoDuration(file);
  if (duration > MAX_VERTICAL_VIDEO_SECONDS + 0.25) {
    const error = new Error(`Your video is ${Math.ceil(duration)} seconds. We can only accept videos up to ${MAX_VERTICAL_VIDEO_SECONDS} seconds.`);
    error.code = "VIDEO_TOO_LONG";
    error.duration = duration;
    throw error;
  }
  return { duration };
}

export async function validateVerticalMediaPackage(input = {}) {
  const extras = Array.from(input.extraImageFiles || []);
  // Only the cover image is mandatory. Extra images and the video are optional;
  // we still enforce the upper limit and validate a video whenever one is added.
  if (!input.coverImageFile && !input.coverImageUrl) throw new Error("Add one cover image.");
  if (extras.length > MAX_EXTRA_IMAGE_COUNT) {
    throw new Error(`You can add up to ${MAX_EXTRA_IMAGE_COUNT} extra images.`);
  }
  if (input.videoFile) {
    await validateVerticalVideo(input.videoFile, { trimStart: input.videoTrimStart, trimEnd: input.videoTrimEnd });
  }
}
