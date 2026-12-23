import { SUPABASE_API } from "../../lib/supabaseClient";

// The small picture a business, private or NGO account may show beside its two
// lines: checked and shrunk on the phone, then served from a public bucket.

export const EMBLEM_BUCKET = "explore-verification-emblems";
export const EMBLEM_SIZE = 256;
export const EMBLEM_MIN_SIZE = 200;
export const EMBLEM_TYPES = ["image/jpeg", "image/png", "image/webp"];
const PICKED_MAX_BYTES = 30 * 1024 * 1024;

export function emblemOf(application) {
  return (application?.evidence || []).find((item) => item.kind === "emblem" && (!item.status || item.status === "active")) || null;
}

export function emblemUrl(path) {
  if (!path) return "";
  return `${SUPABASE_API.url}/storage/v1/object/public/${EMBLEM_BUCKET}/${String(path).split("/").map(encodeURIComponent).join("/")}`;
}

function problem(code) {
  return Object.assign(new Error(code), { code });
}

function decode(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => resolve({ image, release: () => URL.revokeObjectURL(url) });
    image.onerror = () => { URL.revokeObjectURL(url); reject(problem("emblem_type")); };
    image.src = url;
  });
}

// A 256 × 256 square on white. The whole picture stays visible, so a wide logo
// is never cut.
export async function shrinkEmblem(file) {
  if (!file || !EMBLEM_TYPES.includes(String(file.type).toLowerCase()) || file.size > PICKED_MAX_BYTES) throw problem("emblem_type");
  const { image, release } = await decode(file);
  try {
    const { naturalWidth: width, naturalHeight: height } = image;
    if (Math.max(width, height) < EMBLEM_MIN_SIZE) throw problem("emblem_small");
    const canvas = document.createElement("canvas");
    canvas.width = EMBLEM_SIZE;
    canvas.height = EMBLEM_SIZE;
    const context = canvas.getContext("2d");
    context.fillStyle = "#FFFFFF";
    context.fillRect(0, 0, EMBLEM_SIZE, EMBLEM_SIZE);
    context.imageSmoothingQuality = "high";
    const scale = EMBLEM_SIZE / Math.max(width, height);
    context.drawImage(image, (EMBLEM_SIZE - width * scale) / 2, (EMBLEM_SIZE - height * scale) / 2, width * scale, height * scale);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) throw problem("emblem_type");
    return blob;
  } finally {
    release();
  }
}
