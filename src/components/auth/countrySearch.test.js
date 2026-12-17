import assert from "node:assert/strict";
import test from "node:test";

import { matchCountries } from "./countrySearch.js";

const COUNTRIES = [
  { name: "Ghana", iso2: "GH", dialCode: "+233" },
  { name: "Germany", iso2: "DE", dialCode: "+49" },
  { name: "Nigeria", iso2: "NG", dialCode: "+234" },
];

test("the country sheet finds a country by name, ISO code or dialling code", () => {
  assert.deepEqual(matchCountries(COUNTRIES, "").map((c) => c.iso2), ["GH", "DE", "NG"]);
  assert.deepEqual(matchCountries(COUNTRIES, "  gha ").map((c) => c.iso2), ["GH"]);
  assert.deepEqual(matchCountries(COUNTRIES, "de").map((c) => c.iso2), ["DE"]);
  assert.deepEqual(matchCountries(COUNTRIES, "+23").map((c) => c.iso2), ["GH", "NG"]);
  assert.deepEqual(matchCountries(COUNTRIES, "234").map((c) => c.iso2), ["NG"]);
  assert.deepEqual(matchCountries(COUNTRIES, "atlantis"), []);
});
