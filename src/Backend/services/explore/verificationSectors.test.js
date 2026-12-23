import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { GLOBAL_COUNTRY_PROFILES } from "../../../data/globalCountryProfiles.js";
import { DEFAULT_LIMITS as limits, displayCounter } from "./exploreVerificationModel.js";
import {
  GOVERNMENT_LEVELS, evidenceFor, isHighOffice, linesFrom, questionKeys, sectorDetailsFor, settleAnswers, roleSuggestions, shortTitle, shortWorkplace, stateNames, workplacePlan,
} from "./verificationSectors.js";
import { VERIFICATION_SECTORS } from "../../../i18n/verificationSectors.js";

const names = Object.fromEntries(GLOBAL_COUNTRY_PROFILES.map((country) => [country.iso2, country.name]));
const lines = (iso, role) => stateNames(iso, names[iso], role, limits);
const plan = (iso, level, role) => workplacePlan({ level, role, countryIso: iso, countryName: names[iso], limits });
const fits = (text) => { const c = displayCounter(text, limits.institutionWords, limits.institutionChars); return !c.empty && !c.over; };

test("the line below a leader's title, in every kind of country", () => {
  assert.deepEqual(lines("SL", "President"), ["Republic of Sierra Leone", "Government of Sierra Leone"]);
  assert.deepEqual(lines("SL", "Chief Minister"), ["Government of Sierra Leone", "Republic of Sierra Leone"]);
  assert.equal(lines("SL", "Vice President")[0], "Republic of Sierra Leone");
  assert.equal(lines("ES", "King")[0], "Kingdom of Spain");
  assert.equal(lines("GB", "Prime Minister")[0], "Government of the United Kingdom");
  assert.equal(lines("US", "President")[0], "United States of America");
  assert.equal(lines("AE", "Prime Minister")[0], "Government of the United Arab Emirates");
  assert.equal(lines("JP", "Prime Minister")[0], "Government of Japan");
  assert.equal(lines("DE", "Chancellor")[0], "Government of Germany");
  assert.equal(lines("CI", "Prime Minister")[0], "Government of Côte d'Ivoire");
  assert.deepEqual(plan("GH", "national", "President"), { kind: "state", options: ["Republic of Ghana", "Government of Ghana"], fill: "Republic of Ghana" });
});

test("every country in the app has a line that fits on a post", () => {
  assert.ok(GLOBAL_COUNTRY_PROFILES.length > 240);
  for (const { iso2, name } of GLOBAL_COUNTRY_PROFILES) {
    for (const role of ["President", "Prime Minister"]) {
      const options = stateNames(iso2, name, role, limits);
      assert.ok(options.length >= 1, iso2);
      options.forEach((text) => assert.ok(fits(text), `${iso2}: ${text}`));
    }
    for (const level of GOVERNMENT_LEVELS) {
      const { options, fill } = plan(iso2, level, "Minister");
      options.forEach((text) => assert.ok(shortWorkplace(text, limits), `${iso2} ${level}: ${text}`));
      assert.ok(!fill || options.includes(fill), `${iso2} ${level}`);
    }
  }
});

test("nothing is written in for people unless it is certain", () => {
  assert.equal(plan("SL", "national", "Minister").fill, "");
  assert.ok(plan("SL", "national", "Minister").options.includes("Ministry of Finance"));
  assert.ok(plan("US", "national", "Director").options.includes("Department of Health"));
  assert.equal(plan("US", "parliament", "Senator").fill, "United States Congress");
  assert.equal(plan("PE", "parliament", "Member of Parliament").fill, "");
  assert.equal(plan("GH", "embassy", "High Commissioner").fill, "High Commission of Ghana");
  assert.deepEqual(plan("IN", "regional", "Chief Minister"), { kind: "choose", options: [], fill: "" });
});

test("titles and workplaces shorten only when they must", () => {
  for (const level of GOVERNMENT_LEVELS) roleSuggestions("government", level).forEach((role) => assert.equal(shortTitle("government", role, limits), role));
  for (const sector of ["business", "private", "ngo"]) roleSuggestions(sector).forEach((role) => assert.ok(shortTitle(sector, role, limits), role));
  assert.equal(shortWorkplace("Ministry of Finance", limits), "Ministry of Finance");
  assert.equal(shortWorkplace("Ministry of Foreign Affairs and International Cooperation", limits), "Ministry of Foreign Affairs");
  assert.equal(shortWorkplace("Ministère de la Santé publique", limits), "Ministère de la Santé publique");
});

test("the highest offices are recognised in the app's languages", () => {
  for (const role of ["President", "Deputy Prime Minister", "minister of health", "Vice-President", "Ministre de la Santé", "Presidente", "Ministra", "Ministerin", "Bundeskanzlerin", "Министр", "وزير الصحة", "总统", "大臣", "मंत्री", "মন্ত্রী", "Menteri", "Bộ trưởng"]) {
    assert.ok(isHighOffice("government", role), role);
  }
  for (const role of ["Director", "Ministerial driver", "Nurse", "Teacher", ""]) assert.ok(!isHighOffice("government", role), role);
  assert.ok(!isHighOffice("business", "President"));
});

test("each sector asks with its own words and documents", () => {
  assert.equal(evidenceFor("government", "Minister")[0], "appointment_letter");
  assert.equal(evidenceFor("government", "Teacher")[0], "staff_id");
  assert.equal(evidenceFor("private", "Doctor", { worksFor: "self" })[0], "professional_licence");
  const known = VERIFICATION_SECTORS.en;
  for (const level of GOVERNMENT_LEVELS) assert.ok(known[questionKeys("government", { level }).workplace], level);
  for (const sector of ["business", "private", "ngo"]) {
    for (const worksFor of ["company", "self"]) {
      const { role, workplace } = questionKeys(sector, { worksFor });
      assert.ok(known[role] && known[workplace], sector);
    }
  }
});

test("the answers stay true to each other", () => {
  const context = { sector: "government", limits, countryNameOf: (iso) => names[iso] || "" };
  let state = { fields: { officialPosition: "", officialInstitution: "", displayPosition: "", displayInstitution: "" }, details: {}, ownWords: false };
  const say = (patch, sector = "government") => { state = settleAnswers(state, patch, { ...context, sector }); return [state.fields.displayPosition, state.fields.displayInstitution]; };
  say({ fields: { institutionCountryIso: "SL" } });
  assert.deepEqual(say({ fields: { officialPosition: "President" } }), ["President", "Republic of Sierra Leone"]);
  assert.deepEqual(say({ fields: { officialPosition: "Chief Minister" } }), ["Chief Minister", "Government of Sierra Leone"]);
  assert.deepEqual(say({ fields: { institutionCountryIso: "KE" } }), ["Chief Minister", "Government of Kenya"]);
  assert.deepEqual(say({ fields: { officialPosition: "Minister" } }), ["Minister", ""]);
  assert.deepEqual(say({ fields: { officialInstitution: "Ministry of Finance" } }), ["Minister", "Ministry of Finance"]);
  assert.deepEqual(say({ fields: { officialPosition: "Deputy Minister" } }), ["Deputy Minister", "Ministry of Finance"]);
  say({ fields: { officialInstitution: "Kenya Tea Board" } });
  assert.deepEqual(say({ details: { level: "agency" } }), ["Deputy Minister", "Kenya Tea Board"], "a name they typed is never replaced");
  assert.deepEqual(say({ fields: { displayInstitution: "MoF" }, ownWords: true }), ["Deputy Minister", "MoF"]);
  assert.deepEqual(say({ fields: { officialPosition: "Speaker" } }), ["Deputy Minister", "MoF"], "their own words stay");

  assert.deepEqual(linesFrom("private", { officialPosition: "Lawyer", officialInstitution: "" }, { worksFor: "self" }, limits), { displayPosition: "Lawyer", displayInstitution: "Self-employed" });
  assert.deepEqual(sectorDetailsFor("business", { city: "Lagos", level: "council", registrationNumber: " RC 1 " }), { registrationNumber: "RC 1", city: "Lagos" });
  assert.deepEqual(sectorDetailsFor("government", { department: "Budget" }, { state: true }), { level: "national" });
});

test("the app and the database know the same high offices", () => {
  const app = readFileSync(new URL("./verificationSectors.js", import.meta.url), "utf8");
  const database = readFileSync(new URL("../../../../supabase/migrations/20261224090000_explore_verification_sectors.sql", import.meta.url), "utf8");
  const patterns = [...app.matchAll(/^const HIGH_OFFICE\w* = \/(.*)\/i;$/gm)].map(([, pattern]) => pattern);
  assert.equal(patterns.length, 2);
  patterns.forEach((pattern) => assert.ok(database.includes(`~ '${pattern}'`), pattern.slice(0, 60)));
});
