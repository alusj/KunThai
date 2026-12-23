// The rules for voice posts that play by themselves (no React, no browser
// globals; unit-tested). postVoicePlayer.js carries them out.

/** Only voice posts longer than this can be kept playing with the padlock. */
export const VOICE_LOCK_MIN_SECONDS = 10;
/** How much of the voice card must be on screen to start, and to go on. */
export const VOICE_START_RATIO = 0.6;
export const VOICE_KEEP_RATIO = 0.25;

export function canLockVoicePost(seconds) {
  return Number(seconds) > VOICE_LOCK_MIN_SECONDS;
}

/**
 * May a voice post start without a tap? Not while one is kept playing with the
 * padlock, after the person paused one (`quiet`, until they press play again),
 * while something is already heard, while the microphone is on, or with
 * KunThai off screen.
 */
export function mayStartByItself({ locked = false, quiet = false, playing = false, otherSound = false, recording = false, hidden = false } = {}) {
  return !(locked || quiet || playing || otherSound || recording || hidden);
}

/**
 * The voice post to start: properly on screen, autoplay on, not heard to the
 * end yet, and the nearest to the middle of the screen.
 * Each entry: { postId, ratio, autoplay, center }.
 */
export function pickVoicePost(entries = [], { heard = new Set(), middle = 0 } = {}) {
  return entries
    .filter((entry) => entry.autoplay && entry.ratio >= VOICE_START_RATIO && !heard.has(entry.postId))
    .sort((a, b) => Math.abs(a.center - middle) - Math.abs(b.center - middle))[0] || null;
}

/** Has the playing post been scrolled away? A post can be drawn twice (feed and profile). */
export function voicePostLeft(entries = [], postId = "") {
  return !entries.some((entry) => entry.postId === postId && entry.ratio >= VOICE_KEEP_RATIO);
}
