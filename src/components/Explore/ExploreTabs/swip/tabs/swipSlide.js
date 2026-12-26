// How a slide in Swip decides and lands (Android, where Swip moves the clips
// itself). Timed against TikTok on a Galaxy A06 with the same swipe: there a
// clip is in place about 150 ms after the finger lifts, four fifths of the
// way within 70 ms, and eases in over the rest. Swip took 190 ms and more.

// Fast at first, then a soft landing.
export const SWIP_GLIDE_EASING = "cubic-bezier(0.16, 1, 0.3, 1)";
const GLIDE_SHORT_MS = 130;
const GLIDE_FULL_MS = 180;

// The rest of the way, whole or in part.
export function swipGlideMs(distance, height) {
  const share = Math.min(1, Math.abs(distance) / Math.max(1, height));
  return Math.round(GLIDE_SHORT_MS + (GLIDE_FULL_MS - GLIDE_SHORT_MS) * share);
}

// The finger's speed as it lifts, in px per ms, up being negative: measured
// over its last movement, so a flick at the end of a slow drag counts, and a
// finger that rested before lifting does not.
const RELEASE_WINDOW_MS = 100;
export function swipeReleaseSpeed(trail, now) {
  const recent = (trail || []).filter((point) => now - point.at <= RELEASE_WINDOW_MS);
  if (recent.length < 2) return 0;
  const first = recent[0];
  const last = recent[recent.length - 1];
  return (last.y - first.y) / Math.max(1, last.at - first.at);
}

const FLICK_MIN_PX = 24;
const FLICK_SPEED = 0.3;
const DRAG_SHARE = 0.18;

// Whether the swipe goes on to the next clip (or the one before), or the clip
// goes back to its place.
export function swipeMovesOn({ dy, speed = 0, height = 1 }) {
  if (Math.abs(dy) < FLICK_MIN_PX) return false;
  const same = Math.sign(speed) === Math.sign(dy);
  if (Math.abs(speed) >= FLICK_SPEED) return same;
  return Math.abs(dy) >= height * DRAG_SHARE;
}

// Where the clip on screen is in the list. A clip that is no longer there
// leaves its place to the one that took it.
export function placeOfClip(videos, clip, byId = true) {
  const found = byId && clip.id ? videos.findIndex((post) => post.id === clip.id) : -1;
  return found >= 0 ? found : Math.min(Math.max(clip.index, 0), Math.max(videos.length - 1, 0));
}
