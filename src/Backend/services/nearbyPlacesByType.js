// Nearby Area: real places of one kind around the person (hospitals, police,
// pharmacies, fire stations, fuel, garages, hotels, ATMs).
//
// The word search (Photon / Nominatim) matches names and addresses, so
// "hospital" found "Hospital Road" and hospitals in other countries, and
// missed hospitals whose names do not say "hospital". This asks Photon's
// nearby lookup (/reverse) for the places TAGGED as that kind in
// OpenStreetMap, nearest first, whatever their name: about a second. (The
// Overpass servers give the same places but took 12-45 s from Freetown.)
// Data © OpenStreetMap contributors (ODbL).

const PHOTON_REVERSE_URL = "https://photon.komoot.io/reverse";
const REQUEST_TIMEOUT_MS = 8000;
const NEAR_RADIUS_KM = 10;
const WIDE_RADIUS_KM = 40;
const MIN_NEAR_RESULTS = 3;
const ASK_LIMIT = 40;
const RESULT_LIMIT = 25;
const SAME_PLACE_M = 250;
const CACHE_MS = 10 * 60 * 1000;

// What each button finds (OpenStreetMap key:value tags) and the words that
// mean it when typed. `kind` gives each place its own label ("Clinic", "Bank").
export const PLACE_TYPE_SEARCHES = {
  hospital: {
    tags: ["amenity:hospital", "amenity:clinic", "amenity:doctors", "healthcare:hospital", "healthcare:clinic", "healthcare:centre"],
    // "emergency hospital" is not here: in Freetown that is a hospital's
    // name (Emergency Hospital, Goderich), so the name search finds it.
    words: ["hospital", "clinic", "health centre", "health center", "doctor", "medical centre", "medical center"],
    kind: ({ value }) => (value === "hospital" ? "hospital" : "clinic"),
  },
  police: {
    tags: ["amenity:police"],
    words: ["police", "police station", "police post"],
    kind: () => "police",
  },
  pharmacy: {
    tags: ["amenity:pharmacy", "healthcare:pharmacy", "shop:chemist"],
    words: ["pharmacy", "drug store", "drugstore", "chemist", "medicine store"],
    kind: () => "pharmacy",
  },
  fire: {
    tags: ["amenity:fire_station"],
    words: ["fire station", "fire service", "fire force", "fire brigade"],
    kind: () => "fire",
  },
  fuel: {
    tags: ["amenity:fuel"],
    words: ["fuel", "fuel station", "petrol", "petrol station", "gas station", "filling station"],
    kind: () => "fuel",
  },
  garage: {
    tags: ["shop:car_repair", "shop:tyres", "craft:car_repair"],
    words: ["garage", "mechanic", "car repair", "tyre", "tire", "tyre repair", "tire repair", "vulcanizer"],
    kind: ({ value }) => (value === "tyres" ? "tyres" : "garage"),
  },
  hotel: {
    tags: ["tourism:hotel", "tourism:guest_house", "tourism:motel"],
    words: ["hotel", "guest house", "guesthouse", "lodge", "motel", "safe stay"],
    kind: ({ value }) => (value === "guest_house" ? "guestHouse" : "hotel"),
  },
  atm: {
    tags: ["amenity:atm", "amenity:bank", "amenity:bureau_de_change", "amenity:money_transfer", "amenity:payment_centre"],
    words: ["atm", "bank", "cash point", "cashpoint", "mobile money", "money transfer"],
    kind: ({ value }) => (value === "atm" ? "atm" : value === "bank" ? "bank" : "money"),
  },
};

const FILLER_WORDS = new Set(["near", "nearby", "nearest", "closest", "close", "around", "me", "my", "to", "in", "area", "the", "a", "an", "find", "any", "open", "now"]);

function normalizeWords(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((word) => word && !FILLER_WORDS.has(word))
    .join(" ");
}

function singular(text) {
  return text
    .split(" ")
    .map((word) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word))
    .join(" ");
}

/**
 * The kind of place a search asks for ("hospital", "police stations near me",
 * "nearest ATM"), or "" for anything else ("Hospital Road", "Lumley").
 */
export function placeTypeForSearch(text) {
  const words = normalizeWords(text);
  if (!words) return "";
  const forms = new Set([words, singular(words)]);
  for (const [type, search] of Object.entries(PLACE_TYPE_SEARCHES)) {
    if (search.words.some((word) => forms.has(word))) return type;
  }
  return "";
}

function coordinate(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function pointOf(place) {
  const lat = coordinate(place?.lat ?? place?.latitude);
  const lng = coordinate(place?.lng ?? place?.lon ?? place?.longitude);
  return lat == null || lng == null ? null : { lat, lng };
}

export function metersBetween(a, b) {
  const toRad = (value) => (value * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/** Photon's nearby lookup for one kind of place within `radiusKm`. */
export function placeTypeLookupUrl(type, center, radiusKm = NEAR_RADIUS_KM) {
  const search = PLACE_TYPE_SEARCHES[type];
  const point = pointOf(center);
  if (!search || !point) return "";
  const params = new URLSearchParams({
    lat: point.lat.toFixed(5),
    lon: point.lng.toFixed(5),
    radius: String(radiusKm),
    limit: String(ASK_LIMIT),
    lang: "en",
  });
  search.tags.forEach((tag) => params.append("osm_tag", tag));
  return `${PHOTON_REVERSE_URL}?${params.toString()}`;
}

function addressOf(props) {
  const street = [props.housenumber, props.street].filter(Boolean).join(" ");
  const area = props.district || props.locality || "";
  const town = props.city || props.county || "";
  return [street, area, town].filter((part, index, list) => part && list.indexOf(part) === index).join(", ");
}

/**
 * Photon features as Nearby search results, nearest first. Places without a
 * name are labelled by their kind ("Police station"); copies of one place
 * (the same name twice, an unnamed building beside the named hospital) are
 * dropped. `labelFor(kind)` gives the shown kind label.
 */
export function photonToPlaces(data, { type, center, labelFor = (kind) => kind, limit = RESULT_LIMIT } = {}) {
  const search = PLACE_TYPE_SEARCHES[type];
  const origin = pointOf(center);
  if (!search) return [];
  const places = (Array.isArray(data?.features) ? data.features : [])
    .map((feature) => {
      const [lng, lat] = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : [];
      const point = pointOf({ lat, lng });
      if (!point) return null;
      const props = feature.properties || {};
      const kind = search.kind({ key: props.osm_key, value: props.osm_value });
      const kindLabel = labelFor(kind);
      const ownName = String(props.name || "").trim();
      const address = addressOf(props);
      const distanceMeters = origin ? metersBetween(origin, point) : null;
      return {
        id: `osm-${props.osm_type || "N"}${props.osm_id ?? `${point.lat},${point.lng}`}`,
        name: ownName || kindLabel,
        label: ownName || kindLabel,
        placeName: ownName || kindLabel,
        address: address ? `${kindLabel} · ${address}` : kindLabel,
        fullAddress: [ownName || kindLabel, address, props.country].filter(Boolean).join(", "),
        country: props.country || "",
        countryCode: String(props.countrycode || "").toLowerCase(),
        category: kindLabel,
        placeKind: kind,
        placeType: type,
        named: Boolean(ownName),
        lat: point.lat,
        lng: point.lng,
        distanceMeters,
        fromMapData: true,
      };
    })
    .filter(Boolean)
    .sort((left, right) => (left.distanceMeters ?? Infinity) - (right.distanceMeters ?? Infinity));

  // Named places first claim their spot, so an unnamed building beside a
  // named hospital is not listed as a second hospital.
  const kept = [];
  const ordered = [...places.filter((place) => place.named), ...places.filter((place) => !place.named)];
  for (const place of ordered) {
    const copy = kept.some((other) => {
      if (metersBetween(other, place) > SAME_PLACE_M) return false;
      if (!place.named) return other.placeKind === place.placeKind || other.named;
      return other.name.toLowerCase() === place.name.toLowerCase();
    });
    if (!copy) kept.push(place);
  }
  return kept
    .sort((left, right) => (left.distanceMeters ?? Infinity) - (right.distanceMeters ?? Infinity))
    .slice(0, limit);
}

async function getJson(url, { timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = setTimeout(() => controller?.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers: { Accept: "application/json" }, signal: controller?.signal });
    if (!response.ok) throw new Error(`Place lookup ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data?.features)) throw new Error("Place lookup without places");
    return data;
  } finally {
    clearTimeout(timer);
  }
}

// Word-search results that are streets ("Hospital Road"): never what a
// kind-of-place search wants. Photon and Nominatim give the road's kind.
const ROAD_KINDS = new Set([
  "motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "service",
  "living_street", "track", "path", "footway", "road", "pedestrian", "street", "highway",
  "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link", "bus_stop",
]);

export function isRoadResult(place) {
  return ROAD_KINDS.has(String(place?.category || "").toLowerCase());
}

const cache = new Map();

/**
 * Places of `type` around `center`, nearest first: within 10 km, or within
 * 40 km when fewer than three named ones are that close. Rejects when the
 * lookup failed, so the caller can fall back to the word search.
 */
export async function findNearbyPlacesOfType(type, center, { labelFor, ask = getJson, now = Date.now() } = {}) {
  const point = pointOf(center);
  if (!PLACE_TYPE_SEARCHES[type] || !point) return [];
  const key = `${type}|${point.lat.toFixed(2)}|${point.lng.toFixed(2)}`;
  const kept = cache.get(key);
  let data = kept && now - kept.at < CACHE_MS ? kept.data : null;

  if (!data) {
    data = await ask(placeTypeLookupUrl(type, point, NEAR_RADIUS_KM));
    const near = photonToPlaces(data, { type, center: point, labelFor });
    if (near.filter((place) => place.named).length < MIN_NEAR_RESULTS) {
      const wide = await ask(placeTypeLookupUrl(type, point, WIDE_RADIUS_KM)).catch(() => null);
      if (wide?.features?.length > (data.features?.length || 0)) data = wide;
    }
    cache.set(key, { at: now, data });
  }
  return photonToPlaces(data, { type, center: point, labelFor });
}

// For tests.
export function forgetNearbyPlacesOfType() {
  cache.clear();
}
