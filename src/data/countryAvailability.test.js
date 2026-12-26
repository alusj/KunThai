import test from "node:test";
import assert from "node:assert/strict";
import { GLOBAL_COUNTRY_PROFILES, applyCountryConfigOverrides } from "./globalCountryProfiles.js";
import {
  getCompanyServiceCategoryOptions,
  getPassengerFleetFilterOptions,
  getPersonalServiceCategoryOptions,
  getTransportCapabilities,
} from "./globalTransportCapabilities.js";
import * as availability from "./globalFeatureAvailability.js";

test("every country has all sector defaults and local ride and delivery options before overrides load", () => {
  const isos = new Set(GLOBAL_COUNTRY_PROFILES.map(profile => profile.iso2));
  assert.equal(isos.size, GLOBAL_COUNTRY_PROFILES.length);
  assert.ok(isos.size >= 252);
  for (const iso of isos) {
    const {country, features} = availability.getCountryFeatureAvailability(iso);
    assert.equal(country.iso2, iso);
    for (const key of availability.GLOBAL_FEATURE_KEYS) assert.equal(features[key], true, iso + " " + key);
    const {rideOptions, deliveryOptions} = getTransportCapabilities(iso);
    assert.ok(rideOptions.length && deliveryOptions.length, iso);
  }
});

test("a parent sector can disable new requests even if the individual action is enabled", () => {
  applyCountryConfigOverrides({ countries: [{ iso2: "TZ", features: { explore:false, urmall:false, seller_registration:true } }] });
  for (const key of ["urfeed", "swip", "direct_messages", "seller_registration"]) {
    assert.throws(() => availability.requireCountryFeature(key, "TZ"), {code: "COUNTRY_FEATURE_UNAVAILABLE"});
  }
  assert.doesNotThrow(() => availability.requireCountryFeature("emergency_assistance", "TZ"));
});

test("the market explicitly selected for a new request controls availability", () => {
  applyCountryConfigOverrides({ countries: [{ iso2: "GH", features: { seller_registration: false, urmall: true, adverts: false } }] });
  assert.equal(availability.isFeatureAvailable("seller_registration", {country_code:"GH"}), false);
  assert.equal(availability.isFeatureAvailable("urmall", "GH"), true);
  assert.throws(() => availability.requireCountryFeature("seller_registration", { countryIso: "GH" }), { code: "COUNTRY_FEATURE_UNAVAILABLE" });
  assert.doesNotThrow(() => availability.requireCountryFeature("seller_registration", "KE"));
  assert.doesNotThrow(() => availability.requireCountryFeature("transport_booking", "GH"));
  assert.equal(availability.isFeatureAvailable("adverts", {countryCode:"GH"}), false);
});

test("an explicitly empty fleet list cannot offer a prohibited ride or delivery", () => {
  applyCountryConfigOverrides({ countries: [{iso2:"NG", rideFleetTypes:[], deliveryFleetTypes:["van"]}] });
  assert.deepEqual(getTransportCapabilities("NG").rideOptions, []);
  assert.deepEqual(getTransportCapabilities("NG").deliveryOptions.map(x=>x.label), ["Van"]);
  applyCountryConfigOverrides({ countries: [{iso2:"NG", rideFleetTypes:[], deliveryFleetTypes:[]}] });
  assert.deepEqual(getTransportCapabilities("NG").deliveryOptions, []);
  applyCountryConfigOverrides({ countries: [{iso2:"GB", rideFleetTypes:["car"]}] });
  assert.deepEqual(getTransportCapabilities("GB").deliveryOptions.map(x=>x.label), ["Bike","Van"]);
});

test("fleet registration and passenger filters offer only enabled modes", () => {
  const configure = (rideFleetTypes, deliveryFleetTypes) => applyCountryConfigOverrides({
    countries: [{iso2:"KE", rideFleetTypes, deliveryFleetTypes}],
  });
  configure([], ["van"]);
  assert.deepEqual(getPersonalServiceCategoryOptions("KE"), ["Delivery"]);
  assert.deepEqual(getCompanyServiceCategoryOptions("KE"), ["Delivery only", "Rental"]);
  assert.deepEqual(getPassengerFleetFilterOptions("KE", "ride"), []);
  assert.deepEqual(getPassengerFleetFilterOptions("KE", "delivery").map(type => type.value), ["", "Car"]);
  configure(["motorcycle"], []);
  assert.deepEqual(getPersonalServiceCategoryOptions("KE"), ["Transport"]);
  assert.deepEqual(getCompanyServiceCategoryOptions("KE"), ["Ride only", "Rental"]);
  assert.deepEqual(getPassengerFleetFilterOptions("KE", "delivery"), []);
  configure([], []);
  assert.deepEqual(getPersonalServiceCategoryOptions("KE"), []);
  assert.deepEqual(getCompanyServiceCategoryOptions("KE"), []);
  assert.deepEqual(getPassengerFleetFilterOptions("KE"), []);
  configure(["motorcycle", "car"], ["motorcycle", "van"]);
  assert.deepEqual(getPersonalServiceCategoryOptions("KE"), ["Transport", "Delivery", "Both"]);
  assert.deepEqual(getCompanyServiceCategoryOptions("KE"), ["Ride only", "Delivery only", "Ride and delivery", "Rental"]);
  assert.deepEqual(getPersonalServiceCategoryOptions("GB"), ["Transport", "Delivery"]);
});
