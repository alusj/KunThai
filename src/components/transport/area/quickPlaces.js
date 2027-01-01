// The sliding buttons at the top of Nearby Area. Each looks only a set distance
// around the person, and the nearest one found is shown on the map. Farther
// ones stay in the Emergency list (SOS), which looks 10 km and then 40 km.

import { findNearbyPlacesOfType, metersBetween } from "../../../Backend/services/nearbyPlacesByType.js";
import { placeTypeForLocation } from "../../../Backend/services/nearbyPlaceTypes.js";
import { FLEET_FOCUS_RADIUS_KM } from "./fleetFocus.js";

export const QUICK_PLACE_RADIUS_M = 5000;
export const FLEET_RADIUS_M = FLEET_FOCUS_RADIUS_KM * 1000;
// Measured by road before one is called the nearest: the closest in a straight
// line can be across a river.
const ROAD_CANDIDATES = 5;

// `kind`: "fleet" shows live operators, "map" asks the map data (and KunThai's
// own approved places) for that type, "added" shows places people added.
// `category` is the Nearby Area category the rest of the screen knows.
// White on each colour reads at 4.5:1 or better.
export const QUICK_PLACES = [
  { id: "fleet", kind: "fleet", icon: "fleet", color: "#15803d", category: "Fleets" },
  { id: "pickup", kind: "added", icon: "pickup", color: "#047857", category: "Pickup" },
  { id: "police", kind: "map", icon: "police", color: "#1d4ed8", category: "Emergency" },
  { id: "hospital", kind: "map", icon: "hospital", color: "#b91c1c", category: "Emergency" },
  { id: "fire", kind: "map", icon: "fire", color: "#c2410c", category: "Emergency" },
  { id: "pharmacy", kind: "map", icon: "pharmacy", color: "#0f766e", category: "Emergency" },
  { id: "fuel", kind: "map", icon: "fuel", color: "#854d0e", category: "Services" },
  { id: "shops", kind: "added", icon: "shop", color: "#7e22ce", category: "Shops" },
  { id: "schools", kind: "added", icon: "school", color: "#4338ca", category: "Schools" },
  { id: "markets", kind: "added", icon: "market", color: "#9f1239", category: "Markets" },
];

export function quickPlaceById(id) {
  return QUICK_PLACES.find((place) => place.id === id) || null;
}

function pointOf(place) {
  if (place?.lat == null || place?.lng == null) return null;
  const lat = Number(place.lat);
  const lng = Number(place.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

/** Places within `radiusM` of the person in a straight line, nearest first. */
export function placesWithin(places = [], origin, radiusM = QUICK_PLACE_RADIUS_M) {
  const from = pointOf(origin);
  if (!from) return [];
  return places
    .filter(pointOf)
    .map((place) => ({ ...place, straightMeters: metersBetween(from, pointOf(place)) }))
    .filter((place) => place.straightMeters <= radiusM)
    .sort((a, b) => a.straightMeters - b.straightMeters);
}

/** KunThai's own approved places that this button stands for. */
export function approvedPlacesFor(quick, locations = []) {
  if (!quick) return [];
  if (quick.kind === "added") return locations.filter((location) => location?.category === quick.category);
  if (quick.kind === "map") return locations.filter((location) => placeTypeForLocation(location).icon === quick.icon);
  return [];
}

/**
 * The nearest place for a button: { places, nearest } (nearest first; empty
 * when there is none within the distance). Rejects only when the map data
 * could not be asked and KunThai has none of its own nearby either, so
 * "none found" always means the search really looked.
 */
export async function findQuickPlace(quick, origin, {
  locations = [],
  labelFor,
  askPlaces = findNearbyPlacesOfType,
  roadDistances,
  radiusM = QUICK_PLACE_RADIUS_M,
} = {}) {
  const own = placesWithin(approvedPlacesFor(quick, locations), origin, radiusM);
  let found = [];
  if (quick.kind === "map") {
    try {
      found = placesWithin(await askPlaces(quick.id, origin, { labelFor }), origin, radiusM);
    } catch (error) {
      if (!own.length) throw error;
    }
  }
  // The same place in both lists shows once, as KunThai's own.
  const places = [...own, ...found.filter((place) => !own.some((mine) => metersBetween(mine, place) < 120))]
    .sort((a, b) => a.straightMeters - b.straightMeters);
  if (!places.length) return { places, nearest: null };

  const close = places.slice(0, ROAD_CANDIDATES);
  const roads = roadDistances ? await roadDistances(origin, close).catch(() => []) : [];
  const measured = close.map((place, index) => ({
    ...place,
    roadMeters: Number.isFinite(roads?.[index]) ? roads[index] : null,
  }));
  // By road when every candidate has a road distance; otherwise a place
  // without one would lose to a farther place that has one.
  const byRoad = measured.every((place) => place.roadMeters !== null);
  if (byRoad) measured.sort((a, b) => a.roadMeters - b.roadMeters);
  return { places: [...measured, ...places.slice(ROAD_CANDIDATES)], nearest: measured[0] };
}

/** A square around the person that holds the whole circle, for the camera. */
export function boundsAround(origin, radiusM) {
  const from = pointOf(origin);
  if (!from) return null;
  const dLat = radiusM / 111195;
  const dLng = dLat / Math.max(0.05, Math.cos((from.lat * Math.PI) / 180));
  return [[from.lng - dLng, from.lat - dLat], [from.lng + dLng, from.lat + dLat]];
}
