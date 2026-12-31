// KAI — answers kept on the device (pure, no imports, tested in Node).
//
// The server already shares answers for identical requests, but each repeat
// still costs a round trip and a serverless call. For KAI tasks whose answer
// only depends on public data (a product's explanation, a review or
// discussion summary, what a search means) the phone keeps the answer for a
// few hours, so opening the same product again is instant and free.

export const DEVICE_CACHED_TASKS = new Set([
  "urmall.product_explain",
  "urmall.review_summary",
  "explore.discussion_summary",
  "explore.search_intent",
]);

const STORAGE_KEY = "kunthai.ai.answers.v1";
export const DEVICE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const DEVICE_CACHE_LIMIT = 40;

// FNV-1a over the request, as two 32-bit halves (enough to tell a few dozen
// requests apart; the full request is never stored).
export function answerKey(body) {
  let text = "";
  try {
    text = JSON.stringify(body) || "";
  } catch {
    return "";
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ code, 0x811c9dc5) >>> 0;
  }
  return `${h1.toString(36)}${h2.toString(36)}${text.length.toString(36)}`;
}

function readAll(storage) {
  try {
    const value = JSON.parse(storage?.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function readDeviceAnswer(body, { storage = globalThis.localStorage, now = Date.now() } = {}) {
  if (!storage || !DEVICE_CACHED_TASKS.has(body?.task)) return null;
  const key = answerKey(body);
  if (!key) return null;
  const entry = readAll(storage).find((item) => item?.key === key);
  if (!entry || now - Number(entry.savedAt || 0) > DEVICE_CACHE_TTL_MS) return null;
  return entry.value || null;
}

export function saveDeviceAnswer(body, value, { storage = globalThis.localStorage, now = Date.now() } = {}) {
  if (!storage || !value || !DEVICE_CACHED_TASKS.has(body?.task)) return;
  const key = answerKey(body);
  if (!key) return;
  try {
    const next = [{ key, savedAt: now, value }, ...readAll(storage).filter((item) => item?.key !== key)]
      .filter((item) => now - Number(item?.savedAt || 0) <= DEVICE_CACHE_TTL_MS)
      .slice(0, DEVICE_CACHE_LIMIT);
    storage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage full or unavailable: the server cache still answers.
  }
}
