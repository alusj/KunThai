// A shared UrMall card (an Explore post or a chat card) opens its item or
// Service profile at once: what the screen needs is fetched while the card
// is on screen (and again on the first touch if that copy has gone stale),
// so the tap only switches screens. It used to fetch after the tap, while
// the person looked at UrMall's feed waiting for the screen to come up.
import { fetchPeopleListing, fetchServiceProvider } from "../../../Backend/services/marketplace/peopleMarketService";
import { requestMarketplaceScreen } from "../../../Backend/services/notificationBannerService";

// A fetched item or provider is used for a tap within this long; after that
// it is fetched again (a price or status may have changed).
const FRESH_MS = 2 * 60 * 1000;
const MAX_ENTRIES = 40;
const entries = new Map();

function cardKey(card) {
  if (!card?.id) return "";
  return `${card.kind === "service" ? "service" : "item"}:${card.id}`;
}

function fetchCard(card) {
  return card.kind === "service" ? fetchServiceProvider(card.id) : fetchPeopleListing(card.id);
}

function fresh(entry, now = Date.now()) {
  return Boolean(entry) && now - entry.at < FRESH_MS;
}

// Starts (or reuses) the fetch for a card. Returns the promise of the item or
// provider (null when it is gone); never throws.
export function prefetchUrMallCard(card) {
  const key = cardKey(card);
  if (!key) return Promise.resolve(null);
  const current = entries.get(key);
  if (fresh(current)) return current.promise;
  const entry = { at: Date.now(), value: undefined, promise: null };
  entry.promise = fetchCard(card)
    .then((value) => {
      entry.value = value || null;
      return entry.value;
    })
    .catch(() => {
      // A failed read is not kept: the tap fetches again and shows why.
      if (entries.get(key) === entry) entries.delete(key);
      return null;
    });
  entries.set(key, entry);
  if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value);
  return entry.promise;
}

// The item or provider already fetched for this card, or null.
export function cachedUrMallCard(card) {
  const entry = entries.get(cardKey(card));
  return fresh(entry) && entry.value ? entry.value : null;
}

// The in-flight or finished fetch for this item or provider, if any: the
// screen waits on it instead of starting a second read. It resolves to null
// when that read failed or found nothing (the screen then reads it itself).
export function pendingUrMallCard(kind, id) {
  const entry = entries.get(cardKey({ kind, id }));
  return fresh(entry) ? entry.promise : Promise.resolve(null);
}

// Opens the card's item or Service profile in UrMall, with the copy fetched
// in advance when there is one.
export function openUrMallCard(card) {
  if (!card?.id) return;
  const service = card.kind === "service";
  const ready = cachedUrMallCard(card);
  requestMarketplaceScreen(
    service ? "service-provider" : "people-listing",
    service
      ? { providerId: card.id, ...(ready ? { provider: ready } : {}) }
      : { listingId: card.id, ...(ready ? { listing: ready } : {}) },
  );
}

export function forgetUrMallCards() {
  entries.clear();
}
