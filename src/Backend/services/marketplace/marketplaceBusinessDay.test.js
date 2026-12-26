import assert from "node:assert/strict";
import test from "node:test";

import { getMarketplaceBusinessDay } from "./marketplaceBusinessDay.js";

test("a restaurant's day follows its own location across time zones and daylight saving", () => {
  const sunday = new Date("2026-07-05T05:00:00Z");
  assert.equal(getMarketplaceBusinessDay("US", { latitude: 40.71, longitude: -74.01 }, sunday), 0);
  assert.equal(getMarketplaceBusinessDay("US", { latitude: "34.05", longitude: "-118.25" }, sunday), 6);
  const losAngeles = { latitude: 34.05, longitude: -118.25 };
  assert.equal(getMarketplaceBusinessDay("US", losAngeles, new Date("2026-07-05T07:30:00Z")), 0);
  assert.equal(getMarketplaceBusinessDay("US", losAngeles, new Date("2026-01-04T07:30:00Z")), 6);
});

test("east and west Australian restaurants can have different menus at the same instant", () => {
  const instant = new Date("2026-07-06T14:30:00Z");
  assert.equal(getMarketplaceBusinessDay("AU", { latitude: -33.87, longitude: 151.21 }, instant), 2);
  assert.equal(getMarketplaceBusinessDay("AU", { latitude: -31.95, longitude: 115.86 }, instant), 1);
});

test("invalid, missing and placeholder pins retain the country fallback", () => {
  const instant = new Date("2026-07-05T02:00:00Z");
  for (const pin of [null, {}, { latitude: "", longitude: null }, { latitude: 0, longitude: 0 },
    { latitude: 40, longitude: " " }, { latitude: 999, longitude: 1 }, { latitude: "bad", longitude: 1 }]) {
    assert.equal(getMarketplaceBusinessDay("us", pin, instant), 6);
  }
  assert.equal(getMarketplaceBusinessDay("", null, instant), 0);
});
