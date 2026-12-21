import assert from "node:assert/strict";
import test from "node:test";

import {
  BADGE_COLORS,
  assuranceKey,
  badgeCategory,
  headerLines,
  isVerifiableUserId,
  normalizeIdentityRow,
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
