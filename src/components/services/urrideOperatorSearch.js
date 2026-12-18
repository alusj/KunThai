// Text rules for UrRide's operator search, shared by the server search call
// (search_urride_operators) and the on-phone fallback used when the server
// can't be reached.
//
// Plates and KT IDs are compared without spaces, dashes or case, so "aky 123"
// finds AKY-123 and "kt12345" finds KT-12345. Passengers type the vehicle words
// they use on the street (keke, okada, taxi…); those become the stored fleet
// types (tricycle, motorcycle, car).

const FLEET_TYPE_WORDS = {
  tricycle: ["tricycle", "keke", "kekeh", "napep", "marwa", "maruwa", "tuktuk", "tuk tuk", "rickshaw", "auto rickshaw", "bajaj", "pragya"],
  motorcycle: ["motorcycle", "motorbike", "motor bike", "bike", "okada", "achaba", "boda", "boda boda", "moto", "scooter", "delivery bike"],
  car: ["car", "taxi", "cab", "saloon", "kabu kabu", "van", "delivery van"],
};

const lowerCompact = (value) => String(value || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export function compactSearchText(value) {
  return String(value || "").replace(/[^a-z0-9]/gi, "").toUpperCase();
}

// Fleet types a passenger's words point at: "keke" → tricycle, "taxi" → car.
// Three letters is enough to start matching ("oka" → okada); shorter text
// only counts when it is a whole word ("car").
export function fleetTypesForQuery(query) {
  const text = lowerCompact(query);
  if (!text) return [];
  return Object.entries(FLEET_TYPE_WORDS)
    .filter(([, words]) => words.some((word) => {
      const compact = lowerCompact(word);
      return compact === text || (text.length >= 3 && compact.startsWith(text));
    }))
    .map(([type]) => type);
}

const SCOPE_FIELDS = {
  all: ["plate", "code", "names", "company", "type", "location"],
  car: ["names"],
  plate: ["plate"],
  category: ["type"],
  code: ["code"],
  location: ["location"],
};

function includesText(value, text) {
  return Boolean(text) && String(value || "").toLowerCase().includes(text);
}

// The on-phone version of the server's matching, for when the search can't
// reach the server: same fields, same spacing rules, no ranking.
export function matchesFleetSearch(fleet, query, scope = "all") {
  const text = String(query || "").trim().toLowerCase();
  if (!text) return true;
  const compact = compactSearchText(text);
  const fields = SCOPE_FIELDS[scope] || SCOPE_FIELDS.all;
  const plate = compactSearchText(fleet?.plateNumber);
  const code = compactSearchText(fleet?.operatorId);
  const types = fleetTypesForQuery(text);

  return fields.some((field) => {
    if (field === "plate") return compact.length >= 2 && plate.includes(compact);
    if (field === "code") {
      if (compact.length < 2) return false;
      return code.includes(compact) || (/^\d+$/.test(compact) && code.includes(`KT${compact}`))
        || compactSearchText(fleet?.companyCode).includes(compact);
    }
    if (field === "names") return includesText(fleet?.operatorName, text) || includesText(fleet?.fleetName, text);
    if (field === "company") return includesText(fleet?.companyName, text);
    if (field === "type") {
      return types.includes(String(fleet?.fleetType || "").toLowerCase())
        || includesText(fleet?.displayType, text)
        || includesText(fleet?.serviceCategory, text);
    }
    if (field === "location") {
      return [fleet?.currentLocation, fleet?.lastKnownLocation, fleet?.operatingArea].some((place) => includesText(place, text));
    }
    return false;
  });
}

// Whether a query is worth sending to the server: two letters, or a vehicle
// word on its own.
export function isServerSearchable(query, scope = "all") {
  if (scope === "company") return false;
  const text = String(query || "").trim();
  return text.length >= 2 || (["all", "category"].includes(scope) && fleetTypesForQuery(text).length > 0);
}
