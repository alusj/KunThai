import test from "node:test";
import assert from "node:assert/strict";
import { GLOBAL_COUNTRY_PROFILES, validateCountryPhone, normalizeCountryPhoneDigits, validateInternationalPhone, constrainCountryPhoneInput } from "./globalCountryProfiles.js";
import examples from "libphonenumber-js/mobile/examples";

test("national numbers respect the local plan, including gaps in allowed lengths", () => {
  assert.equal(validateCountryPhone("1234", "TZ").valid, false);
  assert.equal(validateCountryPhone("0712 345 678", "TZ").valid, true);
  assert.equal(validateCountryPhone("55512345", "IS").valid, false);
  assert.equal(validateCountryPhone("5551234", "IS").valid, true);
  assert.equal(validateCountryPhone("2425550100", "BS").valid, true);
  assert.equal(validateCountryPhone("5550100", "BS").valid, false);
  assert.equal(validateCountryPhone("", "TZ", { required: false }).valid, true);
});

test("national prefixes, international access codes and pasted numbers normalize once", () => {
  assert.equal(normalizeCountryPhoneDigits("06 20 1234567", "HU"), "201234567");
  assert.equal(normalizeCountryPhoneDigits("00 255 712 345 678", "TZ"), "712345678");
  assert.equal(normalizeCountryPhoneDigits("8 701 1234567", "KZ"), "7011234567");
  assert.equal(normalizeCountryPhoneDigits("06 612 3456", "CG"), "066123456");
  assert.equal(validateInternationalPhone("+9991234567", "US").valid, false);
});

test("country-specific mobile examples keep all digits and are accepted for newly covered plans", () => {
  for (const country of GLOBAL_COUNTRY_PROFILES) {
    if (!examples[country.iso2] || country.mapCenter) continue;
    const national = examples[country.iso2];
    const full = country.dialCode + national;
    assert.equal(normalizeCountryPhoneDigits(full, country), national, country.iso2);
    assert.equal(validateCountryPhone(full, country).valid, true, country.iso2);
  }
});

test("a newly narrowed plan cannot truncate a legacy sign-in or recovery number", () => {
  const options = {existingAccount: true};
  const legacy = "35422222222";
  const typed = constrainCountryPhoneInput(legacy, "IS", options);
  assert.equal(typed.replace(/\D/g, ""), legacy);
  assert.equal(validateCountryPhone(typed, "IS", options).valid, true);
  assert.equal(validateCountryPhone("+354" + legacy, "IS").valid, false);
  assert.equal(validateCountryPhone("1234567890123", "IS", options).valid, false);
  assert.equal(validateCountryPhone("123", "IS", options).valid, false);
  assert.equal(validateCountryPhone("1234", "SG", options).valid, false);
});
