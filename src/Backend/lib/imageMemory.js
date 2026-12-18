// What the app remembers about photos between screens.
//
// Only the main screen on show is built (App.jsx isPageMounted), so moving
// Explore -> UrMall -> Explore rebuilds every photo. Without help the phone
// may have let go of a photo's file by then and reads it back from its disk
// cache (or asks the network) while the screen shows grey boxes.
//
// - Shown photos: the addresses of photos drawn since the app opened, so a
//   rebuilt photo is drawn at once, with no placeholder or fade.
// - Kept photos: the files of the most recently shown small copies stay in
//   memory, so a rebuilt screen gets them in the same frame. Only small
//   copies (~70 KB each, 640 px) are kept, never originals or videos: 120 of
//   them is about 8 MB. Let go of when the iPhone warns about memory (its
//   page was ended for memory before; see App.jsx isPageMounted).
// - Loading ahead: the first photos of a screen not yet opened are fetched
//   while the app starts (dashboardPreloadService.js), as small copies only.
import { MEMORY_WARNING_EVENT } from "../services/lifecycleAudit.js";
import { isSmallCopy, smallCopiesToWarm, touchRecent } from "./imageMemoryModel.js";
import { originalOfSmallCopy } from "./smallImageCopyModel.js";
import { missingSmallCopies, noteMissingSmallCopy } from "./smallImageCopy.js";

const SHOWN_LIMIT = 600;
const KEPT_LIMIT = 120;

const shownImages = new Map();
const keptImages = new Map();
const warmedImages = new Set();

// Inline previews (data:, blob:) are left out: a data: address is the whole
// picture as text, and a blob: one is gone once its screen lets go of it.
function isInline(url) {
  return /^(data|blob):/i.test(String(url || ""));
}

export function rememberShownImage(url) {
  if (url && !isInline(url)) touchRecent(shownImages, url, true, SHOWN_LIMIT);
}

export function wasImageShown(url) {
  return Boolean(url) && shownImages.has(url);
}

export function forgetShownImage(url) {
  shownImages.delete(url);
  keptImages.delete(url);
}

function loadDetached(url, priority) {
  const image = new Image();
  image.decoding = "async";
  if (priority) image.fetchPriority = priority;
  image.onerror = () => {
    forgetShownImage(url);
    // Not in the page, so smallImageCopy.js does not see this failure.
    noteMissingSmallCopy(originalOfSmallCopy(url));
  };
  image.src = url;
  return image;
}

// Keeps a small copy's file in memory (and loads it if it is not yet).
export function keepImage(url, { priority = "low" } = {}) {
  if (!isSmallCopy(url)) return;
  const kept = keptImages.get(url) || loadDetached(url, priority);
  touchRecent(keptImages, url, kept, KEPT_LIMIT);
}

// Fetches a small copy into the phone's cache once, without keeping it in
// memory: for photos further down a list or carousel.
export function warmImage(url, { priority = "low" } = {}) {
  if (!isSmallCopy(url) || keptImages.has(url) || warmedImages.has(url)) return;
  warmedImages.add(url);
  loadDetached(url, priority);
}

// Loads the small copies of photos that will be shown at `width` CSS pixels
// and keeps them, so the screen draws them at once on its first visit.
export function keepPhotosAhead(urls, width, { limit = 12, priority = "low" } = {}) {
  smallCopiesToWarm(urls, width, missingSmallCopies, limit).forEach((url) => keepImage(url, { priority }));
}

export function warmPhotosAhead(urls, width, { limit = 60 } = {}) {
  smallCopiesToWarm(urls, width, missingSmallCopies, limit).forEach((url) => warmImage(url));
}

export function releaseKeptImages() {
  keptImages.clear();
}

// Installed once from main.jsx: every photo the page finishes loading is
// remembered as shown, and small copies are kept.
export function installImageMemory() {
  if (typeof document === "undefined") return;
  document.addEventListener("load", (event) => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement)) return;
    // The address as the screen wrote it (what useShownImage compares).
    const written = image.getAttribute("src") || "";
    if (!written || isInline(written)) return;
    rememberShownImage(written);
    keepImage(image.currentSrc || image.src);
  }, true);
  window.addEventListener(MEMORY_WARNING_EVENT, releaseKeptImages);
}
