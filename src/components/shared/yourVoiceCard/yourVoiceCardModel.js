// The card that shows, once to every account, that a screenshot brings up
// the Your Voice button. It comes the second time KunThai is opened, or the
// next calm moment after that, and only "Got it" ends it.
const PREFIX = "kunthai.yourVoiceCard.v1:";
const OPENING = 2;
// The app loading again within this long (a restart, a sign-in that comes
// back) is still the same opening.
const SAME_OPENING_MS = 60_000;

function read(storage, userId) {
  try {
    const value = JSON.parse(storage?.getItem(`${PREFIX}${userId}`) || "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

function write(storage, userId, value) {
  try {
    storage?.setItem(`${PREFIX}${userId}`, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the card may come once more.
  }
}

// Counts this opening of the app; true when the card is due in it.
export function countOpening(storage, userId, now = Date.now()) {
  if (!storage || !userId) return false;
  const saved = read(storage, userId);
  if (saved.done) return false;
  const again = Number(saved.at) > 0 && now >= saved.at && now - saved.at < SAME_OPENING_MS;
  const openings = (Number(saved.openings) || 0) + (again ? 0 : 1);
  if (!again) write(storage, userId, { openings, at: now });
  return openings >= OPENING;
}

export function markYourVoiceCardRead(storage, userId) {
  if (userId) write(storage, userId, { done: 1 });
}
