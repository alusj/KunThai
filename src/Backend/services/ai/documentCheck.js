// KAI reads a registration document before it goes on the form.
//
// While KAI fills a registration with the person (formGuideFlow.js), each
// document or photo they pick is sent to KAI's "registration.document_check"
// task: a photo shrunk to a readable JPEG, or a small PDF as it is. KAI says
// what the file is and what it can read on it; documentReview.js compares
// that with the form here in the app. Nothing is kept: the server never
// caches this task and logs only token counts.

import { runAiTask } from "./aiService.js";
import { DOCUMENT_PHOTO_MAX_BYTES, prepareDocumentPhoto } from "./photoSearchImage.js";

function isPdf(file) {
  return String(file?.type || "").toLowerCase() === "application/pdf" || /\.pdf$/i.test(String(file?.name || ""));
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("read-failed"));
    reader.readAsDataURL(file);
  });
}

/**
 * The file as KAI receives it: { file: dataUrl }, or { error } — "tooLarge"
 * for a PDF over the limit, "unreadable" when this browser cannot open the
 * photo, "failed" otherwise.
 */
export async function prepareDocumentForKai(file) {
  if (!file) return { error: "failed" };
  if (isPdf(file)) {
    if (Number(file.size) > DOCUMENT_PHOTO_MAX_BYTES) return { error: "tooLarge" };
    try {
      const dataUrl = await readAsDataUrl(file);
      const base64 = dataUrl.split(",")[1] || "";
      return base64 ? { file: `data:application/pdf;base64,${base64}` } : { error: "failed" };
    } catch {
      return { error: "failed" };
    }
  }
  const prepared = await prepareDocumentPhoto(file);
  return prepared.image ? { file: prepared.image } : { error: prepared.error || "failed" };
}

/**
 * Ask KAI to read one picked file. Resolves { reading } or { error }; throws
 * only when the request itself fails (offline, KAI unavailable, declined).
 */
export async function readDocumentWithKai({ file, slot, photo = false, surface = "urride", language = "", signal } = {}) {
  const prepared = await prepareDocumentForKai(file);
  if (!prepared.file) return { error: prepared.error };
  const response = await runAiTask({
    task: "registration.document_check",
    surface,
    input: { file: prepared.file, slot, kind: photo ? "photo" : "document", language },
    context: { screen: "registration" },
    signal,
  });
  return response?.result?.kind === "document_check" ? { reading: response.result } : { error: "failed" };
}
