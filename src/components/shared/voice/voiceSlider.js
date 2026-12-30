// Sliding a finger along a voice note to hear something again or skip ahead
// (the user, 2026-12-30). Pure rules, unit-tested; useVoiceSlider.js applies
// them and VoiceNoteFace draws them.

// Half the round handle: its middle runs from this far inside one end of the
// bars to this far inside the other, so it never hangs over the edge.
export const KNOB_RADIUS_PX = 8;
// A finger this close to the handle has taken hold of it.
export const KNOB_REACH_PX = 24;
// Less than this is a tap (or a finger that is only resting).
export const SLIDE_START_PX = 5;

const between = (value, low, high) => Math.min(high, Math.max(low, value));

/** Where along the note (0 to 1) this point of the screen is. */
export function fractionAt(clientX, { left = 0, width = 0 } = {}) {
  const track = width - 2 * KNOB_RADIUS_PX;
  if (!(track > 0)) return 0;
  return between((clientX - left - KNOB_RADIUS_PX) / track, 0, 1);
}

/** The middle of the handle, on the screen. */
export function knobX(fraction, { left = 0, width = 0 } = {}) {
  return left + KNOB_RADIUS_PX + between(fraction, 0, 1) * Math.max(0, width - 2 * KNOB_RADIUS_PX);
}

export function holdsKnob(clientX, fraction, box) {
  return Math.abs(clientX - knobX(fraction, box)) <= KNOB_REACH_PX;
}

/**
 * What a finger that has moved dx, dy is doing: "slide", "scroll" (the page,
 * which then keeps it), or "" while it is too early to say.
 */
export function readFinger(dx, dy) {
  if (Math.abs(dx) < SLIDE_START_PX && Math.abs(dy) < SLIDE_START_PX) return "";
  return Math.abs(dx) > Math.abs(dy) ? "slide" : "scroll";
}
