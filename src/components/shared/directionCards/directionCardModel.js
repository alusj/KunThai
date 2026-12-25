// Direction cards point at a real button the first time a user can see it.
// Screens only tag the button with data-direction="<id>"; the host decides
// which single card to show, where to put it, and remembers what was seen.

// Priority when several tagged buttons are visible at once: the "start here"
// actions first, KAI last so it never competes with a service's main action.
export const DIRECTION_CARD_ORDER = [
  // Only there while the Your Voice button has popped up to introduce itself.
  "your-voice",
  "urmall-register",
  "urride-register",
  // Personal accounts (every new account) have no register button, so these
  // are their "start here" actions in UrRide and UrMall.
  "urride-open-booking",
  "urmall-search",
  // Inside the open search overlay, the KAI photo-search camera.
  "urmall-photo-search",
  "urmall-messages",
  "urmall-notifications",
  "urmall-cart",
  "explore-create",
  "urmall-seller-add",
  "urmall-seller-orders",
  "urmall-seller-messages",
  "urmall-seller-notifications",
  "urride-availability",
  "urride-auto-hours",
  "urride-notifications",
  "area-sos",
  "area-lock",
  "area-focus",
  "area-add-location",
  "visibility-credits",
  "kai-assistant",
];

export const DIRECTION_ATTRIBUTE = "data-direction";
// Optional: tips that belong to one business (UrMall seller tips) carry the
// business id here, so every new business gets its own tips.
export const DIRECTION_SCOPE_ATTRIBUTE = "data-direction-scope";
// On a menu or drop-down card while it is open: no tip comes up over it.
export const DIRECTION_QUIET_ATTRIBUTE = "data-direction-quiet";
// Stored by "Hide all tips": no tip shows again, including future ones.
export const HIDE_ALL_DIRECTIONS = "__all__";
// A button must stay visible this long before its card appears, so cards never
// flash during page slides, header reveal animations or startup.
export const DIRECTION_SETTLE_MS = 1100;

const STORAGE_PREFIX = "kunthai.directionCards.v1:";

export function directionStorageKey(userId) {
  return `${STORAGE_PREFIX}${userId || "anonymous"}`;
}

export function readSeenDirections(storage, userId) {
  try {
    const parsed = JSON.parse(storage?.getItem(directionStorageKey(userId)) || "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function writeSeenDirections(storage, userId, seen) {
  try {
    storage?.setItem(directionStorageKey(userId), JSON.stringify([...seen]));
  } catch {
    // Storage full or blocked: the card simply may show again next session.
  }
}

// Sent by the host once tips were seen (detail.ids), and to the host when a
// button is done with its own tip (detail.id).
export const DIRECTION_SEEN_EVENT = "kunthai-direction-seen";
export const DIRECTION_DONE_EVENT = "kunthai-direction-done";

// The key a tip is remembered under: its id, plus the business it belongs to.
export function directionSeenKey(id, scope = "") {
  return scope ? `${id}@${scope}` : id;
}

// Highest-priority unseen id among the ids currently visible on screen.
export function pickDirection(visibleIds, seen) {
  if (seen.has(HIDE_ALL_DIRECTIONS)) return "";
  return DIRECTION_CARD_ORDER.find((id) => visibleIds.includes(id) && !seen.has(id)) || "";
}

// Same, for visible tips given as { id, key } (key = directionSeenKey).
export function pickDirectionEntry(entries, seen) {
  if (seen.has(HIDE_ALL_DIRECTIONS)) return null;
  for (const id of DIRECTION_CARD_ORDER) {
    const entry = entries.find((item) => item.id === id && !seen.has(item.key));
    if (entry) return entry;
  }
  return null;
}

// Place a card of cardWidth x cardHeight next to the target rect inside the
// viewport: below when it fits, otherwise above. The arrow points at the
// target's centre and stays off the card's rounded corners.
export function placeDirectionCard(rect, viewport, card, { gutter = 16, gap = 14, arrowInset = 22 } = {}) {
  const width = Math.min(card.width, viewport.width - gutter * 2);
  const centerX = rect.left + rect.width / 2;
  const fitsBelow = rect.bottom + gap + card.height <= viewport.height - gutter;
  const fitsAbove = rect.top - gap - card.height >= gutter;
  const side = fitsBelow || !fitsAbove ? "below" : "above";
  const top = side === "below" ? rect.bottom + gap : rect.top - gap - card.height;
  const left = Math.min(Math.max(centerX - width / 2, gutter), viewport.width - gutter - width);
  const arrowX = Math.min(Math.max(centerX - left, arrowInset), width - arrowInset);
  return { side, top: Math.round(top), left: Math.round(left), width: Math.round(width), arrowX: Math.round(arrowX) };
}
