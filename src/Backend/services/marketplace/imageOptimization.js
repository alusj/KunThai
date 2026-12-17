// Shared client-side photo preparation for every upload (see
// ../media/prepareMedia.js and ../media/mediaProfiles.js for the sizes used
// by each upload place).
//
// Purpose: cut Supabase Storage size AND Egress. Phone photos are often 3-8 MB at
// 4000px+; stored raw they inflate the bucket and every buyer view re-downloads the
// full-resolution file. Downscaling to a sane max dimension + re-encode before
// upload shrinks each asset by 5-10x with no visible quality loss on product cards.
//
// Every photo also loses where it was taken (GPS): a re-encoded one keeps no
// details at all, and one kept as it was has its location removed
// (photoLocation.js).
//
// Falls back to the original file whenever the browser can't decode/encode it, or
// when re-encoding would not actually be smaller (e.g. already-optimized images).

import { mediaProfile } from "../media/mediaProfiles.js";
import { stripPhotoLocation } from "../media/photoLocation.js";
import { hasTransparency, mayBeTransparent } from "../../lib/imageTransparency.js";

// GIF/SVG are skipped: re-encoding would drop animation/vector fidelity.
function isCompressibleImage(file) {
  return file?.type?.startsWith("image/") && !["image/gif", "image/svg+xml"].includes(file.type);
}

// iPhone HEIC/HEIF photos are converted at any size: not every phone or
// browser can show them.
function needsConversion(file) {
  return /^image\/hei[cf]/i.test(String(file?.type || "")) || /\.hei[cf]$/i.test(String(file?.name || ""));
}

function getCanvasBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Unable to prepare image for upload."));
      },
      type,
      quality,
    );
  });
}

async function decodeImage(file) {
  if (typeof createImageBitmap === "function") {
    try {
      // Decodes off the main thread where supported, so a large photo does not
      // freeze the composer while it is prepared.
      return await createImageBitmap(file);
    } catch {
      // Safari refuses some HEIC/AVIF here; the <img> path below handles those.
    }
  }
  return loadImageElement(file);
}

async function loadImageElement(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Optimize several photos at once, so a multi-image upload sends far less. */
export function optimizeImageFiles(files = [], profile = "default") {
  return Promise.all(Array.from(files || []).map((file) => optimizeImageFile(file, profile)));
}

// Files this module made (or found already small enough), so a second pass
// before upload never re-encodes them and loses quality twice.
const optimizedFiles = new WeakSet();

/**
 * Downscale + re-encode an image File for `profile` (a name from
 * mediaProfiles.js). Returns the original File, without its location, when
 * it is not a compressible image, on any failure, or when the result isn't
 * smaller.
 */
export async function optimizeImageFile(file, profile = "default") {
  if (file && typeof file === "object" && optimizedFiles.has(file)) return file;
  let result = await optimizeImageFileOnce(file, mediaProfile(profile).image || mediaProfile("default").image);
  if (result === file && file?.type?.startsWith?.("image/")) result = await stripPhotoLocation(file);
  if (result && typeof result === "object") optimizedFiles.add(result);
  return result;
}

async function optimizeImageFileOnce(file, settings) {
  if (!isCompressibleImage(file)) return file;
  const convert = needsConversion(file);
  if (!convert && Number(file.size || 0) <= settings.skipBelow) return file;

  try {
    const image = await decodeImage(file);
    const sourceWidth = image.naturalWidth || image.width || 1;
    const sourceHeight = image.naturalHeight || image.height || 1;
    const scale = Math.min(1, settings.maxSide / sourceWidth, settings.maxSide / sourceHeight);
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0, width, height);

    // See-through logos and cut-outs stay see-through (JPEG would turn
    // those parts black): WebP where the browser can make it, else PNG.
    const transparent = mayBeTransparent(file) && hasTransparency(image);
    const blob = await getCanvasBlob(canvas, transparent ? "image/webp" : "image/jpeg", settings.quality);
    image.close?.();
    if (blob.size >= file.size && !convert) return file;

    const extension = blob.type === "image/webp" ? "webp" : blob.type === "image/png" ? "png" : "jpg";
    const optimizedName = (file.name || "image").replace(/\.[^.]+$/, "") || "image";
    return new File([blob], `${optimizedName}.${extension}`, { type: blob.type || "image/jpeg" });
  } catch {
    return file;
  }
}
