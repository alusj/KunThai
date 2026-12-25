// The finger slide between the main screens (Explore, UrMall, UrRide): which
// screen comes in, where both stand, and whether letting go completes it.

export const MAIN_SCREEN_ORDER = ["explore", "marketplace", "transport"];
export const MAIN_SLIDE_SETTLE_MS = 240;
const COMMIT_RATIO = 0.19;
const COMMIT_VELOCITY = 0.3; // px per millisecond
const MIN_FLING_PX = 24;

// A finger moving left brings in the next screen, moving right the one before.
export function mainSlideTarget(page, deltaX) {
  const index = MAIN_SCREEN_ORDER.indexOf(page);
  if (index < 0 || !deltaX) return "";
  return MAIN_SCREEN_ORDER[deltaX < 0 ? index + 1 : index - 1] || "";
}

// The current screen's offset; the one coming in stands one width behind it.
// `sign` is the way both travel: -1 to the next screen, 1 to the one before.
export function mainSlideOffsets(sign, deltaX, width) {
  const current = sign < 0 ? Math.min(0, Math.max(-width, deltaX)) : Math.max(0, Math.min(width, deltaX));
  return { current, incoming: current - sign * width };
}

// How much of each screen shows as they travel: the one leaving fades out all
// the way, the one coming in fades in, a little ahead so that the finger always
// has something to pull.
export function mainSlideFade(offset, width) {
  const progress = Math.min(1, Math.max(0, Math.abs(offset) / (width || 1)));
  return { current: 1 - progress, incoming: progress ** 0.7 };
}

export function mainSlideCommits(sign, deltaX, velocity, width) {
  const distance = deltaX * sign;
  const speed = velocity * sign;
  if (distance <= 0) return false;
  // A flick back at the end calls it off, however far the screens moved.
  if (speed < -COMMIT_VELOCITY) return false;
  return distance > width * COMMIT_RATIO || (distance >= MIN_FLING_PX && speed > COMMIT_VELOCITY);
}
