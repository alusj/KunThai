import assert from "node:assert/strict";
import test from "node:test";

import {
  identityEmblem,
  BADGE_COLORS,
  assuranceKey,
  badgeCategory,
  headerLines,
  isVerifiableUserId,
  normalizeIdentityRow,
  hasAnyBadge,
} from "./verifiedIdentityModel.js";

const professional = normalizeIdentityRow({
  user_id: "a0000000-0000-0000-0000-00000000000a",
  badge_category: "business",
  standard_active: true,
  professional_active: true,
  show_professional: true,
  display_position: "Founder & CEO",
  display_institution: "KAFT Limited",
  assurance_level: "A2",
});

test("badge colours match the agreed palette", () => {
  assert.deepEqual(BADGE_COLORS, {
    standard: "#2583EF", government: "#9298A3", private: "#8952D5", business: "#D6A119", ngo: "#219653",
  });
});

test("unknown categories never draw a badge", () => {
  assert.equal(normalizeIdentityRow({ badge_category: "gold" }).category, null);
  assert.equal(badgeCategory(null, false), null);
  assert.equal(badgeCategory(undefined, true), "standard");
  assert.equal(badgeCategory(professional, false), "business");
  // A loaded identity wins over a stale `verified` flag.
  assert.equal(badgeCategory(normalizeIdentityRow({}), true), null);
});

test("professional post headers replace the username with position and institution", () => {
  assert.deepEqual(headerLines(professional, "post"), {
    professional: true, showUsername: false, position: "Founder & CEO", institution: "KAFT Limited",
  });
  assert.equal(headerLines(professional, "swip").showUsername, false);
});

test("comments show the compact credentials, profile and search keep the username", () => {
  assert.deepEqual(headerLines(professional, "comment"), {
    professional: true, showUsername: false, position: "Founder & CEO", institution: "",
  });
  assert.equal(headerLines(professional, "profile").showUsername, true);
  assert.equal(headerLines(professional, "search").institution, "KAFT Limited");
  assert.equal(headerLines(professional, "list").professional, false);
});

test("hidden, standard or incomplete identities fall back to the username", () => {
  const hidden = { ...professional, showProfessional: false, category: "standard" };
  assert.equal(headerLines(hidden, "post").showUsername, true);
  assert.equal(headerLines({ ...professional, category: "standard" }, "post").professional, false);
  assert.equal(headerLines({ ...professional, displayInstitution: "" }, "post").professional, false);
  assert.equal(headerLines(null, "post").showUsername, true);
});

test("only real user ids are looked up", () => {
  assert.equal(isVerifiableUserId("a0000000-0000-0000-0000-00000000000a"), true);
  assert.equal(isVerifiableUserId("local-123"), false);
  assert.equal(isVerifiableUserId(""), false);
});

test("assurance wording keys", () => {
  assert.equal(assuranceKey("A1"), "exploreVerification.assuranceA1");
  assert.equal(assuranceKey("A9"), "");
});

test("the sign beside the lines: a flag for Government, a picture for the others", () => {
  assert.deepEqual(identityEmblem(normalizeIdentityRow({ badge_category: "government", country_iso: "gh" })), { type: "flag", countryIso: "GH" });
  assert.equal(identityEmblem(normalizeIdentityRow({ badge_category: "government" })), null);
  assert.deepEqual(identityEmblem({ category: "ngo", countryIso: "GH", emblemPath: "a/b.jpg" }), { type: "picture", path: "a/b.jpg" });
  assert.equal(identityEmblem({ category: "business", countryIso: "GH", emblemPath: "" }), null);
  assert.equal(identityEmblem({ category: "standard", emblemPath: "a/b.jpg" }), null);
  assert.equal(identityEmblem(), null);
});

test("the Contributor badge never changes whether an account shows as verified", () => {
  const onlyContributor = normalizeIdentityRow({ contributor: true });
  assert.equal(onlyContributor.contributor, true);
  assert.equal(badgeCategory(onlyContributor), null);
  assert.equal(badgeCategory(onlyContributor, true), "standard");
  const both = normalizeIdentityRow({ badge_category: "standard", standard_active: true, contributor: true });
  assert.equal(badgeCategory(both), "standard");
  assert.equal(normalizeIdentityRow({ badge_category: "standard", standard_active: true }).contributor, false);
  // Hidden by the person themself: they keep any blue tick they had.
  const hidden = normalizeIdentityRow({ contributor: false, contributor_hidden: true });
  assert.deepEqual([hidden.contributor, hidden.contributorHidden, badgeCategory(hidden), badgeCategory(hidden, true)], [false, true, null, "standard"]);
  assert.deepEqual([hasAnyBadge(hidden), hasAnyBadge(normalizeIdentityRow({})), hasAnyBadge(null)], [true, false, false]);
});
