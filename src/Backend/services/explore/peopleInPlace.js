// A new Connections list, without moving the people being looked at: everyone
// from the top of the list down to the last card on the screen stays where
// they are (with their details brought up to date), and the rest of the new
// list follows. Swapped whole, another person could slide under the finger
// just as it taps Connect. The same rule as UrFeed's posts (steadyOrder.js).
//
// seenKeys: the people whose cards are on the screen, or just off it.
export function peopleInPlace(current, fresh, seenKeys, keyOf) {
  let last = -1;
  current.forEach((person, index) => {
    if (seenKeys.has(keyOf(person))) last = index;
  });
  if (last < 0) return fresh;

  const freshByKey = new Map(fresh.map((person) => [keyOf(person), person]));
  // Someone no longer in the list stays until the next time it is opened.
  const held = current.slice(0, last + 1).map((person) => freshByKey.get(keyOf(person)) || person);
  const heldKeys = new Set(held.map(keyOf));
  return [...held, ...fresh.filter((person) => !heldKeys.has(keyOf(person)))];
}

const NEAR_SCREEN_PX = 240;

// The cards name their person in data-person (ConnectionCard.jsx).
export function peopleOnScreen(doc = typeof document === "undefined" ? null : document) {
  const seen = new Set();
  if (!doc) return seen;
  const height = doc.defaultView?.innerHeight || 0;
  doc.querySelectorAll("[data-person]").forEach((card) => {
    const box = card.getBoundingClientRect();
    // A list that is not the one on show has no size.
    if (box.height > 0 && box.bottom > -NEAR_SCREEN_PX && box.top < height + NEAR_SCREEN_PX) seen.add(card.dataset.person);
  });
  return seen;
}
