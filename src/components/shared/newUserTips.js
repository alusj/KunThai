import { HIDE_ALL_DIRECTIONS, readSeenDirections } from "./directionCards/directionCardModel.js";

// What a new account is shown once, by itself: that the main screens slide
// under the finger, and where to reach us (Your Voice). Tips that point at a
// button of a screen are direction cards and are shown to everyone once.

export const NEW_ACCOUNT_DAYS = 14;
export const YOUR_VOICE_TIP = "your-voice";
const SLIDE_KEY = "kunthai.slideHint.v1:";

export function isNewAccount(createdAt, now = Date.now()) {
  const created = Date.parse(createdAt || "");
  return Number.isFinite(created) && now - created < NEW_ACCOUNT_DAYS * 24 * 60 * 60 * 1000;
}

// They have slid between the screens, or have seen the hint.
export function markSlideKnown(storage, userId) {
  try {
    if (userId) storage?.setItem(`${SLIDE_KEY}${userId}`, "1");
  } catch {
    // Storage full or blocked: the hint may come once more.
  }
}

export function needsSlideHint({ storage, userId, createdAt, touch, now = Date.now() }) {
  if (!userId || !touch || !isNewAccount(createdAt, now)) return false;
  try {
    if (storage?.getItem(`${SLIDE_KEY}${userId}`)) return false;
  } catch {
    return false;
  }
  return !readSeenDirections(storage, userId).has(HIDE_ALL_DIRECTIONS);
}

// `screenshots`: only where a screenshot really brings the button up (the
// iPhone and Android apps); a phone's browser is never told about one.
export function needsYourVoiceIntro({ storage, userId, createdAt, screenshots, now = Date.now() }) {
  if (!userId || !screenshots || !isNewAccount(createdAt, now)) return false;
  const seen = readSeenDirections(storage, userId);
  return !seen.has(HIDE_ALL_DIRECTIONS) && !seen.has(YOUR_VOICE_TIP);
}

// One of the main screens is in front with nothing on it: no sheet, tip,
// drawer or full-screen view, and nobody is typing.
export function mainScreenIsCalm() {
  if (document.hidden) return false;
  if (document.querySelector('[aria-modal="true"], .kt-direction-card')) return false;
  const focused = document.activeElement;
  if (focused?.matches?.("input, textarea, select, [contenteditable='true']")) return false;
  const middle = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
  return Boolean(middle?.closest?.(".kt-main-panel"));
}
