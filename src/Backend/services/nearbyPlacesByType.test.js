import assert from "node:assert/strict";
import test from "node:test";

import {
  findNearbyPlacesOfType,
  forgetNearbyPlacesOfType,
  isRoadResult,
  photonToPlaces,
  placeTypeForSearch,
  placeTypeLookupUrl,
} from "./nearbyPlacesByType.js";

const LUMLEY = { lat: 8.457, lng: -13.264 };
const label = (kind) => ({ hospital: "Hospital", clinic: "Clinic", police: "Police station", atm: "ATM", bank: "Bank", money: "Money transfer" }[kind] || kind);

function feature(id, lat, lng, props) {
  return { geometry: { coordinates: [lng, lat] }, properties: { osm_type: "N", osm_id: id, country: "Sierra Leone", countrycode: "SL", ...props } };
}

const HOSPITALS = {
  features: [
    feature(1, 8.4605, -13.2582, { osm_key: "amenity", osm_value: "hospital", name: "Choithram Memorial Hospital", district: "Hill Station" }),
    feature(2, 8.4615, -13.2595, { osm_key: "amenity", osm_value: "hospital", name: "LIFE CARE HOSPITAL", street: "Wilkinson Road", district: "Lumley", city: "Freetown" }),
    feature(3, 8.4572, -13.2730, { osm_key: "amenity", osm_value: "clinic", name: "Wilberforce Village Health Centre" }),
    // An unnamed building inside Life Care's grounds: not a second hospital.
    feature(4, 8.4617, -13.2597, { osm_key: "amenity", osm_value: "hospital" }),
    // The same hospital mapped twice.
    feature(5, 8.4606, -13.2583, { osm_key: "amenity", osm_value: "hospital", name: "Choithram Memorial Hospital" }),
    // An unnamed hospital on its own is still listed, by its kind.
    feature(6, 8.43, -13.28, { osm_key: "healthcare", osm_value: "hospital" }),
    { geometry: {}, properties: { name: "No position" } },
  ],
};

test("typed or tapped kinds of place are recognised, addresses are not", () => {
  assert.equal(placeTypeForSearch("hospital"), "hospital");
  assert.equal(placeTypeForSearch("Hospitals near me"), "hospital");
  assert.equal(placeTypeForSearch("nearest clinic"), "hospital");
  assert.equal(placeTypeForSearch("police station"), "police");
  assert.equal(placeTypeForSearch("Police Stations"), "police");
  assert.equal(placeTypeForSearch("pharmacy"), "pharmacy");
  assert.equal(placeTypeForSearch("fire station"), "fire");
  assert.equal(placeTypeForSearch("fuel station"), "fuel");
  assert.equal(placeTypeForSearch("petrol"), "fuel");
  assert.equal(placeTypeForSearch("car repair"), "garage");
  assert.equal(placeTypeForSearch("hotel"), "hotel");
  assert.equal(placeTypeForSearch("ATM"), "atm");
  assert.equal(placeTypeForSearch("Hospital Road"), "");
  assert.equal(placeTypeForSearch("Lumley"), "");
  assert.equal(placeTypeForSearch("Choithram hospital"), "");
  assert.equal(placeTypeForSearch("Emergency hospital"), "", "a hospital's name in Freetown");
  assert.equal(placeTypeForSearch(""), "");
});

test("the lookup asks for every tag of the kind around the person", () => {
  const url = new URL(placeTypeLookupUrl("hospital", LUMLEY, 10));
  assert.equal(url.origin + url.pathname, "https://photon.komoot.io/reverse");
  assert.equal(url.searchParams.get("lat"), "8.45700");
  assert.equal(url.searchParams.get("lon"), "-13.26400");
  assert.equal(url.searchParams.get("radius"), "10");
  assert.deepEqual(url.searchParams.getAll("osm_tag"), ["amenity:hospital", "amenity:clinic", "amenity:doctors", "healthcare:hospital", "healthcare:clinic", "healthcare:centre"]);
  assert.equal(placeTypeLookupUrl("unknown", LUMLEY), "");
  assert.equal(placeTypeLookupUrl("hospital", null), "");
});

test("real hospitals come back nearest first, each once, with their kind", () => {
  const places = photonToPlaces(HOSPITALS, { type: "hospital", center: LUMLEY, labelFor: label });
  assert.deepEqual(places.map((place) => place.name), [
    "LIFE CARE HOSPITAL",
    "Choithram Memorial Hospital",
    "Wilberforce Village Health Centre",
    "Hospital",
  ]);
  const lifeCare = places[0];
  assert.equal(lifeCare.address, "Hospital · Wilkinson Road, Lumley, Freetown");
  assert.equal(lifeCare.category, "Hospital");
  assert.equal(lifeCare.placeType, "hospital");
  assert.ok(lifeCare.distanceMeters > 600 && lifeCare.distanceMeters < 800, String(lifeCare.distanceMeters));
  assert.equal(places[2].category, "Clinic");
  assert.equal(places[3].named, false);
});

test("ATMs, banks and money shops are told apart", () => {
  const places = photonToPlaces({
    features: [
      feature(1, 8.458, -13.264, { osm_key: "amenity", osm_value: "atm" }),
      feature(2, 8.47, -13.264, { osm_key: "amenity", osm_value: "bank", name: "Vista" }),
      feature(3, 8.48, -13.264, { osm_key: "amenity", osm_value: "bureau_de_change", name: "Afrimoney shop" }),
    ],
  }, { type: "atm", center: LUMLEY, labelFor: label });
  assert.deepEqual(places.map((place) => [place.name, place.category]), [["ATM", "ATM"], ["Vista", "Bank"], ["Afrimoney shop", "Money transfer"]]);
});

test("few places close by widens the search; answers are kept for a while", async () => {
  forgetNearbyPlacesOfType();
  const radii = [];
  const ask = (url) => {
    const radius = Number(new URL(url).searchParams.get("radius"));
    radii.push(radius);
    return Promise.resolve(radius < 20 ? { features: HOSPITALS.features.slice(2, 3) } : HOSPITALS);
  };
  const places = await findNearbyPlacesOfType("hospital", LUMLEY, { labelFor: label, ask, now: 1000 });
  assert.deepEqual(radii, [10, 40]);
  assert.equal(places.length, 4);

  const again = await findNearbyPlacesOfType("hospital", { lat: 8.4571, lng: -13.2641 }, { labelFor: label, ask, now: 2000 });
  assert.equal(radii.length, 2, "kept answer reused");
  assert.equal(again.length, 4);
});

test("a failed lookup is an error the screen can fall back from", async () => {
  forgetNearbyPlacesOfType();
  await assert.rejects(findNearbyPlacesOfType("police", LUMLEY, { ask: () => Promise.reject(new Error("offline")) }));
});

test("streets are dropped from the fallback word search", () => {
  assert.equal(isRoadResult({ name: "Hospital Road", category: "unclassified" }), true);
  assert.equal(isRoadResult({ name: "Hospital Road", category: "tertiary" }), true);
  assert.equal(isRoadResult({ name: "Connaught Hospital", category: "hospital" }), false);
});
