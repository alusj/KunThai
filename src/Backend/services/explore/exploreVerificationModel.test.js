import assert from "node:assert/strict";
import test from "node:test";

import {
  applicationStatusKey,
  credentialStatusKey,
  displayCounter,
  evidenceExtension,
  isAdult,
  limitsFrom,
  missingForSubmit,
  openApplication,
  reusableIdentityCredential,
  sectorKey,
  wordCount,
} from "./exploreVerificationModel.js";

test("status and sector keys fall back safely", () => {
  assert.equal(applicationStatusKey("under_review"), "verificationApply.statusUnderReview");
  assert.equal(applicationStatusKey("unknown"), "verificationApply.statusDraft");
  assert.equal(credentialStatusKey("revoked"), "verificationApply.badgeRevoked");
  assert.equal(sectorKey("ngo"), "verificationApply.sectorNgo");
  assert.equal(sectorKey("space"), "");
});

test("evidence extension prefers the file name, then the type", () => {
  assert.equal(evidenceExtension({ name: "card.JPEG", type: "image/jpeg" }), "jpg");
  assert.equal(evidenceExtension({ name: "blob", type: "application/pdf" }), "pdf");
  assert.equal(evidenceExtension({ name: "", type: "text/plain" }), "bin");
});

test("display counters count words and characters", () => {
  assert.equal(wordCount("  Chief   Medical Officer "), 3);
  assert.deepEqual(displayCounter("Senior Nurse", 3, 20), { words: 2, chars: 12, maxWords: 3, maxChars: 20, over: false, empty: false });
  assert.equal(displayCounter("One two three four", 3, 40).over, true);
  assert.equal(displayCounter("Supercalifragilistic1", 3, 20).over, true);
  assert.equal(displayCounter("   ", 3, 20).empty, true);
});

test("limits use settings and fall back to defaults", () => {
  assert.deepEqual(limitsFrom({ positionWords: 4 }), { positionWords: 4, positionChars: 20, institutionWords: 3, institutionChars: 18, minimumAge: 18 });
});

test("age check uses the date the person turns the minimum age", () => {
  const today = new Date(Date.UTC(2026, 11, 21));
  assert.equal(isAdult("2008-12-21", 18, today), true);
  assert.equal(isAdult("2008-12-22", 18, today), false);
  assert.equal(isAdult("21/12/2000", 18, today), false);
});

test("only an active A2/A3 standard credential can be reused", () => {
  assert.equal(reusableIdentityCredential([{ kind: "standard", status: "active", assurance_level: "A1" }]), null);
  const good = { kind: "standard", status: "active", assurance_level: "A2" };
  assert.equal(reusableIdentityCredential([{ kind: "standard", status: "suspended", assurance_level: "A3" }, good]), good);
});

test("open application ignores closed ones", () => {
  const apps = [{ kind: "standard", status: "rejected" }, { kind: "standard", status: "info_requested", id: "a" }];
  assert.equal(openApplication(apps, "standard").id, "a");
  assert.equal(openApplication(apps, "professional"), null);
});

test("missing fields for a submission", () => {
  const identity = {
    legal_name: "Ama Mensah", date_of_birth: "1990-01-01", country_iso: "GH", id_document_type: "passport",
    evidence: [{ kind: "id_front", evidenceClass: "identity" }, { kind: "selfie", evidenceClass: "identity" }],
  };
  assert.deepEqual(missingForSubmit({ kind: "standard", ...identity }), []);
  assert.deepEqual(missingForSubmit({ kind: "standard", ...identity, date_of_birth: "2015-01-01" }), ["ageNote"]);
  assert.deepEqual(missingForSubmit({ kind: "standard", evidence: [] }),
    ["legalName", "dateOfBirth", "country", "idType", "idFront", "selfie"]);

  const professional = {
    kind: "professional", sector: "private", profession: "Nurse", official_position: "Senior Nursing Officer",
    official_institution: "Korle Bu Teaching Hospital", display_position: "Senior Nurse", display_institution: "Korle Bu",
    evidence: [{ kind: "staff_id", evidenceClass: "professional" }],
  };
  assert.deepEqual(missingForSubmit(professional, { reuseIdentity: true, consent: true }), []);
  assert.deepEqual(missingForSubmit({ ...professional, display_institution: "Korle Bu Teaching Hospital Accra" }, { reuseIdentity: true }),
    ["displayInstitution", "consent"]);
  assert.ok(missingForSubmit(professional, { reuseIdentity: false, consent: true }).includes("idFront"));
});
