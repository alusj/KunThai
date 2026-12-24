// How a row of full-width slides moves (useSlideCarousel.js): the Sponsored
// card and "Services near you" in UrMall.

export const SLIDE_INTERVAL_MS = 4500;
// Distance (px) a finger must travel before a gesture counts as a swipe rather
// than a tap on the slide.
export const SWIPE_THRESHOLD_PX = 40;
// Travel (px) before a touch is read as sideways (slide) or up/down (scroll).
export const AXIS_LOCK_PX = 8;

export function clampSlide(index, maxIndex) {
  return Math.min(Math.max(index, 0), Math.max(0, maxIndex));
}

// The slide shown next on its own: after the last one, back to the first.
export function nextSlide(index, maxIndex) {
  return index >= maxIndex ? 0 : index + 1;
}

// "x" = the finger is moving the slides, "y" = it is scrolling the page,
// "" = too early to tell.
export function touchAxis(dx, dy) {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < AXIS_LOCK_PX) return "";
  return Math.abs(dx) > Math.abs(dy) ? "x" : "y";
}

// Arabic and Urdu lay the slides out from the right, so both the swipe and the
// shift run the other way.
export function slideAfterSwipe({ index, dx, maxIndex, rtl = false }) {
  const forward = rtl ? dx : -dx;
  if (forward >= SWIPE_THRESHOLD_PX) return clampSlide(index + 1, maxIndex);
  if (forward <= -SWIPE_THRESHOLD_PX) return clampSlide(index - 1, maxIndex);
  return clampSlide(index, maxIndex);
}

export function slideTransform({ index, dragPx = 0, rtl = false }) {
  return `translate3d(calc(${rtl ? "" : "-"}${index * 100}% + ${dragPx}px), 0, 0)`;
}
