import { placeTypeForLocation } from "../../../Backend/services/nearbyPlaceTypes.js";

// Area View chips that have their own "Add …" phrase, with its i18n key.
// A whole translated phrase per chip ("Add pickup point"), so languages that
// inflect the noun or put the verb last read naturally.
export const ADD_CATEGORY_ACTION_KEYS = {
  Pickup: "urrideMapFix2.addPickup",
  Shops: "urrideMapFix2.addShops",
  Schools: "urrideMapFix2.addSchools",
  Markets: "urrideMapFix2.addMarkets",
  Emergency: "urrideMapFix2.addEmergency",
  Services: "nearbyPlaces.addServicesAction",
  Community: "urrideMapFix2.addCommunity",
};

// The chip a place on the card belongs to, for its add button: the place's
// own chip ("Shops"), or the chip its kind belongs to ("Pharmacy" → Shops).
// A place of no known kind (a searched restaurant) gets "", and keeps the
// general "Add Missing Location".
export function addCategoryForPlace(location) {
  if (!location) return "";
  if (ADD_CATEGORY_ACTION_KEYS[location.category]) return location.category;
  const place = placeTypeForLocation(location);
  return place.category !== "Other" && ADD_CATEGORY_ACTION_KEYS[place.filter] ? place.filter : "";
}
