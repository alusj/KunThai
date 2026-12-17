import assert from "node:assert/strict";
import test from "node:test";

import { ADD_CATEGORY_ACTION_KEYS, addCategoryForPlace } from "./addCategoryForPlace.js";

test("a place found by a chip offers that chip's add button", () => {
  for (const chip of Object.keys(ADD_CATEGORY_ACTION_KEYS)) {
    assert.equal(addCategoryForPlace({ category: chip, type: "Anything" }), chip);
  }
});

test("a place stored by its kind maps to the chip that kind belongs to", () => {
  assert.equal(addCategoryForPlace({ category: "Pharmacy", type: "Pharmacy" }), "Shops");
  assert.equal(addCategoryForPlace({ category: "Pickup Point" }), "Pickup");
  assert.equal(addCategoryForPlace({ category: "Fuel Station" }), "Services");
  assert.equal(addCategoryForPlace({ category: "Hospital / Clinic" }), "Emergency");
});

test("fleets, searched places of unknown kind and no place keep the general button", () => {
  assert.equal(addCategoryForPlace({ category: "Fleets", type: "Taxi" }), "");
  assert.equal(addCategoryForPlace({ category: "Restaurant", type: "Restaurant" }), "");
  assert.equal(addCategoryForPlace({ category: "Destination" }), "");
  assert.equal(addCategoryForPlace(null), "");
});
