import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_LIMITS, displayCounter } from "./exploreVerificationModel.js";
import {
  POSITION_SUGGESTIONS,
  PROFESSION_SUGGESTIONS,
  displayInstitutionSuggestions,
  displayPositionSuggestions,
  officialPositionSuggestions,
  professionSuggestions,
  sameText,
  shortFormsOf,
} from "./verificationSuggestions.js";

const { positionWords, positionChars, institutionWords, institutionChars } = DEFAULT_LIMITS;

test("every sector has profession and position suggestions, and unknown sectors fall back", () => {
  for (const sector of ["government", "private", "business", "ngo"]) {
    assert.ok(professionSuggestions(sector).length >= 5, sector);
    assert.ok(officialPositionSuggestions(sector).length >= 5, sector);
  }
  assert.deepEqual(professionSuggestions(""), professionSuggestions("private"));
  assert.deepEqual(officialPositionSuggestions(null), officialPositionSuggestions("private"));
});

test("every built-in short title fits the default post limits", () => {
  for (const [sector, pairs] of Object.entries(POSITION_SUGGESTIONS)) {
    for (const [official, short] of pairs) {
      const counter = displayCounter(short, positionWords, positionChars);
      assert.ok(!counter.over && !counter.empty, `${sector}: ${official} -> ${short}`);
    }
  }
  for (const list of Object.values(PROFESSION_SUGGESTIONS)) {
    for (const item of list) assert.ok(item.length <= 80, item);
  }
});

test("the chosen official title puts its own short title first", () => {
  assert.equal(displayPositionSuggestions("private", "Chief Executive Officer", positionWords, positionChars)[0], "CEO");
  assert.equal(displayPositionSuggestions("government", "permanent secretary", positionWords, positionChars)[0], "Perm. Secretary");
  const custom = displayPositionSuggestions("government", "Director of Communications", positionWords, positionChars);
  assert.equal(custom[0], "Director");
  assert.ok(custom.includes("Minister"));
  for (const item of custom) assert.ok(!displayCounter(item, positionWords, positionChars).over, item);
});

test("short institution names come from the official name and respect the limits", () => {
  const forms = displayInstitutionSuggestions("Ministry of Health and Sanitation", institutionWords, institutionChars);
  assert.deepEqual(forms, ["Ministry of Health and Sanitation", "MoHS", "Ministry of Health"]);
  assert.deepEqual(displayInstitutionSuggestions("National Revenue Authority", institutionWords, institutionChars), ["National Revenue Authority", "NRA"]);
  assert.deepEqual(displayInstitutionSuggestions("KunThai", institutionWords, institutionChars), ["KunThai"]);
  assert.deepEqual(displayInstitutionSuggestions("UN Development Programme", institutionWords, institutionChars), ["UN Development Programme", "UNDP"]);
  assert.deepEqual(displayInstitutionSuggestions("", institutionWords, institutionChars), []);
});

test("short forms never return duplicates or forms over the limit", () => {
  const forms = shortFormsOf("Bank of Sierra Leone", 3, 18);
  assert.deepEqual(forms, ["BoSL"]);
  assert.equal(new Set(forms.map((item) => item.toLowerCase())).size, forms.length);
  assert.ok(sameText(" CEO ", "ceo"));
});
