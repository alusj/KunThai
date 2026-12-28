import { readNotificationList, savedSessionUserId, writeNotificationList } from "../../Backend/services/notificationListCache";

// UrRide's cards as last loaded on this phone, per account: the booker's live
// trip ("passenger"), the parcels this person hands over or receives
// ("parcels"), an operator's bookings ("operator", per vehicle) and the
// operator dashboard ("operator-dashboard"). A fresh start, a restart or a
// return to the app shows them with the first picture of the UrRide home
// while the server is asked again (2026-12-27: the cards took 7-13 s to come
// back after the app was reopened). Kept with the other saved lists, so
// signing out clears them (sessionService clearSocialSessionCache).

const MAX_AGE_MS = 12 * 60 * 60 * 1000;
const MAX_ITEMS = 30;
export const URRIDE_CARDS_EVENT = "kunthai-urride-cards";

function scopeOf(kind, key = "") {
  return `urride-card:${kind}${key ? `:${key}` : ""}`;
}

/** The saved copy, or null when there is none (or it is older than 12 hours). */
export function readUrrideCards(kind, key = "", userId = savedSessionUserId()) {
  const entry = readNotificationList(scopeOf(kind, key), userId)[0];
  if (!entry || typeof entry !== "object" || entry.value === undefined) return null;
  if (Date.now() - Number(entry.savedAt || 0) > MAX_AGE_MS) return null;
  return entry.value;
}

export function saveUrrideCards(kind, value, key = "", userId = savedSessionUserId()) {
  const kept = Array.isArray(value) ? value.slice(0, MAX_ITEMS) : value;
  writeNotificationList(scopeOf(kind, key), [{ savedAt: Date.now(), value: kept }], userId);
}

// Every load gets a number; an answer older than one already shown (or than
// a step just taken on the card, markUrrideCardsChanged) is dropped, so a slow
// answer never brings back what the card no longer says.
let lastNumber = 0;
const shownNumber = new Map();
const inFlight = new Map();

function idOf(kind, key, userId) {
  return JSON.stringify([userId, kind, key]);
}

/** A step was just taken on these cards: answers asked for before it are older. */
export function markUrrideCardsChanged(kind, key = "") {
  lastNumber += 1;
  const id = idOf(kind, key, savedSessionUserId());
  shownNumber.set(id, lastNumber);
  inFlight.delete(id);
}

/**
 * Loads one kind of card, saves it on the phone and tells every card of that
 * kind on screen (URRIDE_CARDS_EVENT, detail { kind, key, value }).
 * `reuse`: a load still on its way is shared instead of sending another (the
 * one started at app start, for the card's first look). Something that just
 * changed always asks again.
 */
export function loadUrrideCards(kind, key, load, { reuse = false, keep = (value) => value } = {}) {
  const userId = savedSessionUserId();
  const id = idOf(kind, key, userId);
  const running = inFlight.get(id);
  if (reuse && running) return running;
  lastNumber += 1;
  const number = lastNumber;
  const promise = Promise.resolve()
    .then(load)
    .then((value) => {
      // Signed out or another account since it was asked: not theirs.
      if (!userId || savedSessionUserId() !== userId) return value;
      if (number < (shownNumber.get(id) || 0)) return value;
      shownNumber.set(id, number);
      const kept = keep(value);
      saveUrrideCards(kind, kept, key, userId);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(URRIDE_CARDS_EVENT, { detail: { kind, key, value: kept, userId } }));
      }
      return value;
    })
    .finally(() => {
      if (inFlight.get(id) === promise) inFlight.delete(id);
    });
  inFlight.set(id, promise);
  return promise;
}

/** Calls `onChange(value)` whenever a newer copy of these cards has loaded. */
export function onUrrideCards(kind, key, onChange) {
  if (typeof window === "undefined" || typeof onChange !== "function") return () => {};
  const handler = (event) => {
    const detail = event.detail || {};
    if (detail.kind !== kind || (detail.key || "") !== (key || "")) return;
    if (detail.userId !== savedSessionUserId()) return;
    onChange(detail.value);
  };
  window.addEventListener(URRIDE_CARDS_EVENT, handler);
  return () => window.removeEventListener(URRIDE_CARDS_EVENT, handler);
}
