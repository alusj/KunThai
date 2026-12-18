// What this session already knows about the feed posts it has drawn: which
// ones it has shown, and how tall each one is.
//
// Explore is built again on every return to it (App.jsx keeps one main
// screen), so every post on screen is a new element each time.
//
// Shown: a feed post grows in from nothing when it appears
// (kt-toast-expand-in): invisible, blurred and shrunk, then full size over
// 320 ms. Every post on screen used to play that again on each return: the
// feed showed as an empty space under the header, then the posts grew in,
// shifted and scaled, which looked like a reload. Only a post appearing for
// the first time this session grows in now (a new post, one a refresh brings
// in, the first feed after starting).
//
// Height: on Android a post off screen is not laid out (content-visibility,
// index.css) and counts as 560px tall until it has been drawn once; the phone
// remembers the real height on that element only. On a return every post is
// new, so all of them were 560px in the first frame: the page was scrolled to
// where it had been, but the posts above were the wrong height, and a frame
// later they got their real ones and the feed jumped. Each post now starts at
// the height it had last time.

const KEPT_LIMIT = 2000;
const shownPostIds = new Set();
const postHeights = new Map();

function keepRecent(collection, key, value) {
  collection.delete(key);
  if (collection instanceof Map) collection.set(key, value);
  else collection.add(key);
  if (collection.size > KEPT_LIMIT) collection.delete(collection.keys().next().value);
}

export function feedPostShownBefore(id) {
  return Boolean(id) && shownPostIds.has(String(id));
}

export function rememberFeedPostShown(id) {
  if (!id) return;
  keepRecent(shownPostIds, String(id));
}

export function feedPostHeight(id) {
  return (id && postHeights.get(String(id))) || 0;
}

// The height inside the post's border, as contain-intrinsic-size takes it
// (the border is added on top), to a hundredth of a pixel: rounding to whole
// pixels left each post a pixel off, and the feed moved by a few.
export function rememberFeedPostHeight(id, height) {
  const kept = Math.round((Number(height) || 0) * 100) / 100;
  if (!id || kept <= 0) return;
  keepRecent(postHeights, String(id), kept);
}

// One observer for every post on screen. It reports sizes after the browser
// has laid the page out anyway, so measuring costs no extra layout. A post not
// drawn yet reports the height it was given (560px or its remembered one),
// which is what it would start at next time anyway.
let heightObserver = null;
const observedIds = new WeakMap();

function postsSkippedOffScreen() {
  return typeof document !== "undefined" && document.documentElement.dataset.ktPlatform === "android";
}

export function watchFeedPostHeight(element, id) {
  if (!element || !id || typeof ResizeObserver === "undefined" || !postsSkippedOffScreen()) return () => {};
  if (!heightObserver) {
    heightObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const key = observedIds.get(entry.target);
        const box = entry.contentBoxSize?.[0];
        if (key && box) rememberFeedPostHeight(key, box.blockSize);
      }
    });
  }
  observedIds.set(element, String(id));
  heightObserver.observe(element);
  return () => {
    heightObserver.unobserve(element);
    observedIds.delete(element);
  };
}

// For tests.
export function forgetShownFeedPosts() {
  shownPostIds.clear();
  postHeights.clear();
}
