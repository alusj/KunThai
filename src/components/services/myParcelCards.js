// The parcel cards of someone who hands a parcel over or receives it, once the
// delivery has ended: one card per delivery, and it can be closed for good
// (2026-12-26). While the parcel is moving nothing is hidden: the giver's and
// the receiver's card carry different codes, also on one account.

const CLOSED_KEY = "kunthai-closed-parcel-cards";

export function isEndedParcel(parcel) {
  return parcel?.status === "completed";
}

// Someone who both gave and received it doesn't need the same ending twice.
function oneCardPerEndedDelivery(parcels) {
  const received = new Set(parcels.filter((parcel) => isEndedParcel(parcel) && parcel.role === "receiver").map((parcel) => parcel.tripId));
  return parcels.filter((parcel) => !isEndedParcel(parcel) || parcel.role === "receiver" || !received.has(parcel.tripId));
}

// Per account: a phone can hold the giver's and the receiver's account.
const closedId = (userId, tripId) => `${userId || ""}:${tripId}`;

function readClosed() {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(CLOSED_KEY) || "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export function closeEndedParcel(userId, tripId) {
  if (!tripId) return;
  const id = closedId(userId, tripId);
  try {
    globalThis.localStorage?.setItem(CLOSED_KEY, JSON.stringify([id, ...readClosed().filter((item) => item !== id)].slice(0, 50)));
  } catch {
    // Storage is full or blocked: the card still leaves the screen now.
  }
}

export function parcelCardsToShow(parcels, userId) {
  const closed = new Set(readClosed());
  return oneCardPerEndedDelivery(parcels).filter((parcel) => !isEndedParcel(parcel) || !closed.has(closedId(userId, parcel.tripId)));
}
