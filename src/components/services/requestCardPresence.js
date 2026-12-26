// The booking request card on the UrRide home. While the operator can see it,
// a new request rings but needs no banner: the banner would cover the card
// that says the same thing.
let card = null;

/** Called with the card's element, and with null when it goes. */
export function setRequestCard(element) {
  card = element || null;
}

/** The card is really in front of the operator: on screen, nothing over it. */
export function isRequestCardInView() {
  if (!card?.isConnected || typeof document === "undefined") return false;
  const box = card.getBoundingClientRect();
  const top = Math.max(box.top, 0);
  const bottom = Math.min(box.bottom, window.innerHeight);
  if (box.width < 1 || bottom - top < 80) return false;
  const seen = document.elementFromPoint(box.left + box.width / 2, top + (bottom - top) / 2);
  return Boolean(seen) && card.contains(seen);
}
