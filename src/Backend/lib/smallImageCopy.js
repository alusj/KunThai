import { uploadPublicFile } from "./publicMediaStore.js";
import { parsePublicMediaUrl } from "./publicMediaUrl.js";
import { hasTransparency, mayBeTransparent } from "./imageTransparency.js";
import { codeOfPixels, previewSourceSize } from "./photoPreviewModel.js";
import {
  originalOfSmallCopy,
  smallCopyPath,
  smallCopySize,
  SMALL_COPY_BUCKETS,
} from "./smallImageCopyModel.js";

const MISSING_KEY = "kt-small-copy-missing";
const MISSING_MAX = 300;

// Originals whose small copy failed to load: shown as originals from then on.
export const missingSmallCopies = new Set(readMissing());

function readMissing() {
  try {
    const list = JSON.parse(localStorage.getItem(MISSING_KEY) || "[]");
    return Array.isArray(list) ? list.slice(-MISSING_MAX) : [];
  } catch {
    return [];
  }
}

// Notes an original whose small copy failed to load: it is shown as the
// original from then on (also used by photos loaded ahead, imageMemory.js).
export function noteMissingSmallCopy(original) {
  if (!original || missingSmallCopies.has(original)) return;
  missingSmallCopies.add(original);
  try {
    localStorage.setItem(MISSING_KEY, JSON.stringify([...missingSmallCopies].slice(-MISSING_MAX)));
  } catch {
    // The in-memory list still applies for this session.
  }
}

async function drawSmallCopy(file) {
  const bitmap = await createImageBitmap(file);
  try {
    const size = smallCopySize(bitmap.width, bitmap.height);
    if (!size) return null;
    // A see-through logo would get a black background in a JPEG: its copy is
    // a PNG (served under the same name; the browser goes by its type).
    const transparent = mayBeTransparent(file) && hasTransparency(bitmap);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0, size.width, size.height);
    // JPEG: iPhones cannot encode WebP from a canvas.
    return await new Promise((resolve) => canvas.toBlob(resolve, transparent ? "image/png" : "image/jpeg", 0.7));
  } finally {
    bitmap.close?.();
  }
}

const PREVIEW_WAIT_MS = 1500;

async function readPreviewCode(file) {
  const bitmap = await createImageBitmap(file);
  try {
    const size = previewSourceSize(bitmap.width, bitmap.height);
    if (!size) return "";
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    return codeOfPixels(size.width, size.height, context.getImageData(0, 0, size.width, size.height).data);
  } finally {
    bitmap.close?.();
  }
}

// The tiny copy that goes into a photo's file name (photoPreviewModel.js), or
// "". Never throws, and an upload never waits long for it.
export async function photoPreviewCode(file) {
  if (!String(file?.type || "").startsWith("image/") || typeof createImageBitmap !== "function") return "";
  let timer = 0;
  try {
    return await Promise.race([
      readPreviewCode(file),
      new Promise((resolve) => { timer = window.setTimeout(resolve, PREVIEW_WAIT_MS, ""); }),
    ]);
  } catch {
    return "";
  } finally {
    window.clearTimeout(timer);
  }
}

// After a photo was uploaded to a public bucket, saves its small copy beside
// it. Never throws and never holds up the upload: without a copy the original
// is shown, as before. `originalUrl` (the photo's saved address) keeps the
// copy in the same place as the photo, Supabase or R2.
export async function uploadSmallCopy(bucket, path, file, originalUrl = "") {
  try {
    if (!SMALL_COPY_BUCKETS.includes(bucket) || !path || !file) return;
    if (!String(file.type || "").startsWith("image/") || file.type === "image/gif") return;
    const blob = await drawSmallCopy(file);
    if (!blob) return;
    const provider = parsePublicMediaUrl(originalUrl)?.provider || "supabase";
    await uploadPublicFile(bucket, smallCopyPath(path), blob, {
      cacheControl: "31536000",
      contentType: blob.type || "image/jpeg",
      upsert: true,
      provider,
    });
  } catch {
    // Optional: the original stays the only copy.
  }
}

// A small copy that fails to load is swapped for its original in place, and
// remembered so it is not asked for again. Installed once from main.jsx.
// The failed small copy is not reported to the picture's own error handler:
// the swap is not a failure, and screens that showed "Photo unavailable" or
// the initials on that error hid photos whose original was fine. Only the
// original failing too reaches them.
export function installSmallCopyFallback() {
  if (typeof document === "undefined") return;
  document.addEventListener("error", (event) => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement) || image.dataset.ktSmallCopyFailed) return;
    const original = originalOfSmallCopy(image.currentSrc || image.src);
    if (!original) return;
    image.dataset.ktSmallCopyFailed = "1";
    noteMissingSmallCopy(original);
    event.stopImmediatePropagation();
    image.src = original;
  }, true);
}
