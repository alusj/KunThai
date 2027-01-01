import assert from "node:assert/strict";
import test from "node:test";

import { QUICK_PLACES, approvedPlacesFor, boundsAround, findQuickPlace, placesWithin, quickPlaceById } from "./quickPlaces.js";

const me = { lat: 51.5, lng: -0.12 };
// 0.01° of latitude is about 1.11 km.
const at = (km, extra = {}) => ({ id: `p${km}`, name: `p${km}`, lat: me.lat + km / 111.195, lng: me.lng, ...extra });
const police = quickPlaceById("police");

test("no All and no More, and every button has its own colour", () => {
  const ids = QUICK_PLACES.map(({ id }) => id);
  assert.deepEqual(ids.slice(0, 7), ["fleet", "pickup", "police", "hospital", "fire", "pharmacy", "fuel"]);
  assert.ok(!ids.includes("all") && !ids.includes("more"));
  assert.equal(new Set(QUICK_PLACES.map(({ color }) => color)).size, QUICK_PLACES.length);
});

test("only places within 5 km count, nearest first", () => {
  assert.deepEqual(placesWithin([at(4.9), at(5.2), at(1)], me).map(({ id }) => id), ["p1", "p4.9"]);
  assert.deepEqual(placesWithin([at(1)], null), []);
  assert.deepEqual(placesWithin([{ id: "x", lat: null, lng: null }], me), []);
});

test("the nearest is the nearest by road, when roads are known for all", async () => {
  const askPlaces = async () => [at(1), at(2)];
  const river = await findQuickPlace(police, me, { askPlaces, roadDistances: async () => [9000, 2500] });
  assert.equal(river.nearest.id, "p2");
  assert.equal(river.nearest.roadMeters, 2500);
  const partly = await findQuickPlace(police, me, { askPlaces, roadDistances: async () => [null, 2500] });
  assert.equal(partly.nearest.id, "p1");
  const offline = await findQuickPlace(police, me, { askPlaces, roadDistances: async () => { throw new Error("down"); } });
  assert.equal(offline.nearest.id, "p1");
  assert.equal(offline.nearest.roadMeters, null);
});

test("none found is not the same as a search that failed", async () => {
  const none = await findQuickPlace(police, me, { askPlaces: async () => [at(12)] });
  assert.equal(none.nearest, null);
  await assert.rejects(findQuickPlace(police, me, { askPlaces: async () => { throw new Error("no internet"); } }));
});

test("KunThai's own approved places count, also when the map data fails", async () => {
  const locations = [at(2, { id: "mine", type: "Police", category: "Emergency" }), at(1, { id: "clinic", type: "Hospital / Clinic", category: "Emergency" })];
  assert.deepEqual(approvedPlacesFor(police, locations).map(({ id }) => id), ["mine"]);
  const found = await findQuickPlace(police, me, { locations, askPlaces: async () => { throw new Error("down"); } });
  assert.equal(found.nearest.id, "mine");
  const both = await findQuickPlace(police, me, { locations, askPlaces: async () => [at(2.02, { id: "same" }), at(3)] });
  assert.deepEqual(both.places.map(({ id }) => id), ["mine", "p3"]);
});

test("the camera box holds the circle", () => {
  const [[w, s], [e, n]] = boundsAround(me, 5000);
  assert.ok(Math.abs((n - s) * 111195 - 10000) < 1);
  assert.ok(e - w > n - s, "wider in degrees away from the equator");
});
