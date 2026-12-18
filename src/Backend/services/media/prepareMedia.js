import { optimizeImageFile } from "../marketplace/imageOptimization.js";
import { mediaProfile } from "./mediaProfiles.js";
import { compressVideoForUpload } from "./nativeVideoCompression.js";

// The one step every upload takes before it is sent to Supabase:
//
//   const ready = await prepareMedia(file, "transport");
//
// - Photos are resized and re-encoded for that upload place
//   (mediaProfiles.js) and always lose their GPS location.
// - Videos are compressed on the phone at that place's settings. A video
//   with a chosen part (trim window) goes through prepareVideoForUpload /
//   prepareClipForUpload with the same profile name instead, since those
//   also report which part is left to play.
// - PDFs, Word files and voice notes pass through untouched.
// - Nothing bigger than the original is ever kept, and when anything fails
//   the original is used.
// - What is still over the place's size limit is refused here with a clear
//   message, rather than by the storage server with a technical one.

export class MediaTooLargeError extends Error {
  constructor(file, maxBytes) {
    const limitMb = Math.floor(maxBytes / (1024 * 1024));
    const kind = String(file?.type || "").startsWith("image/") ? "photo" : String(file?.type || "").startsWith("video/") ? "video" : "file";
    super(`This ${kind} is too large to upload. Files here can be up to ${limitMb} MB; choose a smaller one.`);
    this.name = "MediaTooLargeError";
    this.code = "MEDIA_TOO_LARGE";
    this.maxBytes = maxBytes;
  }
}

function isPhoto(file) {
  const type = String(file?.type || "");
  return type.startsWith("image/") || /\.(hei[cf]|jpe?g|png|webp)$/i.test(String(file?.name || ""));
}

function isVideo(file) {
  return String(file?.type || "").startsWith("video/");
}

/** Refuses a file over the profile's size limit with a clear message. */
export function assertWithinLimit(file, profile) {
  const { maxBytes } = mediaProfile(profile);
  if (file && Number.isFinite(maxBytes) && Number(file.size || 0) > maxBytes) throw new MediaTooLargeError(file, maxBytes);
  return file;
}

/**
 * The file to upload for `profile` (a name from mediaProfiles.js). Resolves
 * to the original File when there was nothing to do.
 */
export async function prepareMedia(file, profile = "default", { onProgress } = {}) {
  if (!file) return file;
  let ready = file;
  if (isPhoto(file)) {
    ready = await optimizeImageFile(file, profile);
  } else if (isVideo(file) && mediaProfile(profile).video) {
    ready = (await compressVideoForUpload(file, { profile, onProgress, maxBytes: mediaProfile(profile).maxBytes })).file || file;
  }
  return assertWithinLimit(ready, profile);
}
