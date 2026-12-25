// A tiny copy of a photo that travels inside the photo's own address.
//
// Each photo is given a 25-byte copy of itself (a ThumbHash) when it is
// uploaded, written into its file name: ".../172-ab12.pvYJqGPQw7sFlslqhFafSE.jpg".
// The address arrives with the text of a post, product or message, so the
// screen can draw the tiny copy at once, with nothing more to ask for, and
// the real photo fades in on top (components/shared/Photo.jsx).
//
// Photos uploaded before this keep their names. Their tiny copies are in
// photoPreviewsKept.js, found by a short key made from the photo's path.
//
// No page or Supabase access here, so it is unit-tested.
import { rgbaToThumbHash, thumbHashToApproximateAspectRatio, thumbHashToDataURL } from "thumbhash";

// The library takes at most 100 x 100.
export const PREVIEW_SOURCE_SIZE = 100;
const DRAWN_LIMIT = 300;

const IN_NAME = /\.pv([A-Za-z0-9_-]{14,48})\.[A-Za-z0-9]{2,5}(?:\.sm\.jpg)?(?:[?#]|$)/;
const CODE = /^[A-Za-z0-9_-]{14,48}$/;

export function bytesToCode(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function codeToBytes(code) {
  return Uint8Array.from(atob(String(code).replace(/-/g, "+").replace(/_/g, "/")), (letter) => letter.charCodeAt(0));
}

// The code of a photo's pixels (at most PREVIEW_SOURCE_SIZE on a side).
export function codeOfPixels(width, height, rgba) {
  return bytesToCode(rgbaToThumbHash(width, height, rgba));
}

// The size a photo is drawn at to make its code.
export function previewSourceSize(width, height) {
  if (!width || !height) return null;
  const scale = Math.min(1, PREVIEW_SOURCE_SIZE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// "a/b.jpg" with the code in its name; unchanged when there is no code.
export function withPreviewCode(path, code) {
  if (!CODE.test(String(code || ""))) return path;
  const value = String(path);
  const dot = value.lastIndexOf(".");
  return dot > value.lastIndexOf("/") ? `${value.slice(0, dot)}.pv${code}${value.slice(dot)}` : value;
}

// The key a photo from before is kept under: its bucket and path, shortened
// (FNV-1a, two passes, 8 letters).
export function keptPreviewKey(url) {
  const match = String(url || "").split(/[?#]/)[0].match(/\/storage\/v1\/object\/(?:public|sign)\/(.+)$/);
  if (!match) return "";
  let path = match[1].replace(/\.sm\.jpg$/, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // Kept as it is written.
  }
  const pass = (seed) => {
    let hash = seed;
    for (let index = 0; index < path.length; index += 1) {
      hash = Math.imul(hash ^ path.charCodeAt(index), 16777619) >>> 0;
    }
    return hash.toString(36).padStart(7, "0").slice(-4);
  };
  return pass(2166136261) + pass(3735928559);
}

let keptPreviews = null;

export function setKeptPreviews(previews) {
  keptPreviews = previews;
}

export function previewCodeOf(url) {
  const value = String(url || "");
  const named = value.match(IN_NAME);
  if (named) return named[1];
  if (!keptPreviews) return "";
  const key = keptPreviewKey(value);
  return (key && keptPreviews[key]) || "";
}

const drawn = new Map();

function read(code) {
  if (!code) return null;
  const known = drawn.get(code);
  if (known) return known;
  try {
    const bytes = codeToBytes(code);
    const preview = { url: thumbHashToDataURL(bytes), ratio: thumbHashToApproximateAspectRatio(bytes) };
    drawn.set(code, preview);
    if (drawn.size > DRAWN_LIMIT) drawn.delete(drawn.keys().next().value);
    return preview;
  } catch {
    // Not a real code: the photo simply has no tiny copy.
    return null;
  }
}

// The tiny copy as a picture address, or "" when this photo has none.
export function photoPreviewUrl(url) {
  return read(previewCodeOf(url))?.url || "";
}

// About how wide the photo is for its height, or 0 when not known.
export function photoPreviewRatio(url) {
  return read(previewCodeOf(url))?.ratio || 0;
}
