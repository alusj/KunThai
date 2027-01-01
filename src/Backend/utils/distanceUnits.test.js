import assert from "node:assert/strict";
import test from "node:test";

import { formatRoadDistance, formatWholeDistance, unitForCountry } from "./distanceUnits.js";

test("miles only where road signs use them", () => {
  assert.equal(unitForCountry("US"), "mi-ft");
  assert.equal(unitForCountry("gb"), "mi-yd");
  for (const iso of ["SL", "NG", "IN", "FR", "CA", "AU", "IE", ""]) assert.equal(unitForCountry(iso), "km");
});

test("road distances read naturally in each unit", () => {
  assert.equal(formatRoadDistance(0, "km"), "0 km");
  assert.equal(formatRoadDistance(850, "km"), "850 m");
  assert.equal(formatRoadDistance(999.7, "km"), "1.0 km");
  assert.equal(formatRoadDistance(1440, "km"), "1.4 km");
  assert.equal(formatRoadDistance(24_400, "km", { decimals: 0 }), "24 km");
  assert.equal(formatRoadDistance(1609.344, "mi-ft"), "1.0 mi");
  assert.equal(formatRoadDistance(91, "mi-ft"), "300 ft");
  assert.equal(formatRoadDistance(183, "mi-yd"), "200 yd");
});

test("in right-to-left text a number keeps its unit beside it", () => {
  globalThis.document = { documentElement: { dir: "rtl" } };
  try {
    assert.equal(formatRoadDistance(1440, "km"), "\u20661.4 km\u2069");
    assert.equal(formatWholeDistance(100_000, "km"), "\u2066100 km\u2069");
  } finally {
    delete globalThis.document;
  }
});

test("a balance is whole, and something left never reads as nothing", () => {
  assert.equal(formatWholeDistance(100_000, "km"), "100 km");
  assert.equal(formatWholeDistance(99_999, "km"), "99 km");
  assert.equal(formatWholeDistance(100_000, "mi-ft"), "62 mi");
  assert.equal(formatWholeDistance(400, "km"), "<1 km");
  assert.equal(formatWholeDistance(0, "mi-yd"), "0 mi");
});
