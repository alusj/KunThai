// Pure helpers behind imageMemory.js: no DOM, so they are unit-tested.
import { originalOfSmallCopy, smallCopyUrl } from "./smallImageCopyModel.js";

// Makes `key` the newest entry of a Map used as a recently-used list and
// drops the oldest entries past `limit`. Returns the dropped values.
export function touchRecent(map, key, value, limit) {
  map.delete(key);
  map.set(key, value);
  const dropped = [];
  while (map.size > limit) {
    const [oldestKey, oldestValue] = map.entries().next().value;
    map.delete(oldestKey);
    dropped.push(oldestValue);
  }
  return dropped;
}

// Whether an address is a photo's small copy (the ~70 KB, 640 px copy that
// lists, grids and avatars show; smallImageCopyModel.js).
export function isSmallCopy(url = "") {
  return Boolean(originalOfSmallCopy(url));
}

// The small copies to load ahead for photos that will be shown at `width`
// CSS pixels: one per photo, no repeats, at most `limit`. A photo without a
// small copy is left out: its original is too big to fetch on the chance it
// is looked at.
export function smallCopiesToWarm(urls = [], width = 0, missing = null, limit = 12) {
  const out = [];
  for (const url of urls) {
    if (out.length >= limit) break;
    if (!url) continue;
    const copy = smallCopyUrl(url, width, missing);
    if (isSmallCopy(copy) && !out.includes(copy)) out.push(copy);
  }
  return out;
}
