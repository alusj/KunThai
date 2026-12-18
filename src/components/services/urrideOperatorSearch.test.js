import { test } from "node:test";
import assert from "node:assert/strict";

import { compactSearchText, fleetTypesForQuery, isServerSearchable, matchesFleetSearch } from "./urrideOperatorSearch.js";

const fleet = {
  fleetName: "Freetown Express",
  operatorName: "Aminata Kamara",
  operatorId: "KT-12345",
  plateNumber: "AKY-123",
  fleetType: "Tricycle",
  displayType: "Tricycle",
  serviceCategory: "Transport",
  companyName: "Lumley Rides",
  companyCode: "CO-77",
  currentLocation: "Lumley Beach",
};

test("plates and IDs ignore spaces, dashes and case", () => {
  assert.equal(compactSearchText(" aky-12 3 "), "AKY123");
  assert.ok(matchesFleetSearch(fleet, "aky 123"));
  assert.ok(matchesFleetSearch(fleet, "AKY123", "plate"));
  assert.ok(matchesFleetSearch(fleet, "kt12345", "code"));
  assert.ok(matchesFleetSearch(fleet, "12345", "code"));
  assert.ok(!matchesFleetSearch(fleet, "AKY999"));
});

test("street words find the stored fleet type", () => {
  assert.deepEqual(fleetTypesForQuery("keke"), ["tricycle"]);
  assert.deepEqual(fleetTypesForQuery("Okada"), ["motorcycle"]);
  assert.deepEqual(fleetTypesForQuery("taxi"), ["car"]);
  assert.deepEqual(fleetTypesForQuery("oka"), ["motorcycle"]);
  assert.deepEqual(fleetTypesForQuery("ok"), []);
  assert.deepEqual(fleetTypesForQuery("car"), ["car"]);
  assert.ok(matchesFleetSearch(fleet, "keke", "category"));
  assert.ok(!matchesFleetSearch(fleet, "okada", "category"));
});

test("names, company and area match by their scope", () => {
  assert.ok(matchesFleetSearch(fleet, "aminata", "car"));
  assert.ok(matchesFleetSearch(fleet, "express", "car"));
  assert.ok(!matchesFleetSearch(fleet, "aminata", "plate"));
  assert.ok(matchesFleetSearch(fleet, "lumley rides"));
  assert.ok(matchesFleetSearch(fleet, "beach", "location"));
});

test("only real searches go to the server", () => {
  assert.equal(isServerSearchable("a"), false);
  assert.equal(isServerSearchable("ak"), true);
  assert.equal(isServerSearchable("ak", "company"), false);
  assert.equal(isServerSearchable(""), false);
});
