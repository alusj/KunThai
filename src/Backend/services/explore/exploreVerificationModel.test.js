import assert from "node:assert/strict";
import test from "node:test";

import {
  applicationStatusKey,
  credentialStatusKey,
  displayCounter,
  evidenceExtension,
  hasUsableVideo,
  hasVerificationRecord,
  isAdult,
  limitsFrom,
  missingForSubmit,
  openApplication,
  profileVerificationEntry,
  reusableIdentityCredential,
  sectorKey,
  videoRule,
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
  assert.deepEqual(limitsFrom({ positionWords: 4 }), { positionWords: 4, positionChars: 24, institutionWords: 7, institutionChars: 40, minimumAge: 18 });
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
    official_institution: "Korle Bu Teaching Hospital", institution_country_iso: "GH", display_position: "Senior Nurse", display_institution: "Korle Bu",
    evidence: [{ kind: "staff_id", evidenceClass: "professional" }],
  };
  assert.deepEqual(missingForSubmit(professional, { reuseIdentity: true, consent: true }), []);
  assert.deepEqual(missingForSubmit({ ...professional, display_institution: "Korle Bu Teaching Hospital, Guggisberg Avenue, Accra" }, { reuseIdentity: true }),
    ["displayInstitution", "consent"]);
  assert.ok(missingForSubmit(professional, { reuseIdentity: false, consent: true }).includes("idFront"));
  assert.deepEqual(missingForSubmit({ ...professional, profession: "" }, { reuseIdentity: true, consent: true }), []);
  // The highest offices may send an official web page instead of a document.
  const minister = { ...professional, sector: "government", official_position: "Minister", evidence: [], institutional_website: "https://mof.gov" };
  assert.deepEqual(missingForSubmit(minister, { reuseIdentity: true, consent: true, officialPageEnough: true }), []);
  assert.ok(missingForSubmit(minister, { reuseIdentity: true, consent: true }).length === 1);
});

test("the selfie video: professional, or when an officer asks", () => {
  const settings = { videoForProfessional: true };
  assert.equal(videoRule({ kind: "professional" }, settings), "required");
  assert.equal(videoRule({ kind: "standard" }, settings), "none");
  assert.equal(videoRule({ kind: "standard", info_request: { items: ["selfie_video"] } }, settings), "required");
  assert.equal(videoRule({ kind: "professional" }, { videoForProfessional: false }), "optional");
  assert.equal(videoRule({ kind: "professional" }, {}), "none", "a database without the video never asks for it");

  const video = (createdAt) => [{ kind: "selfie_video", createdAt }];
  const asked = { status: "info_requested", info_requested_at: "2026-12-23T10:00:00Z", info_request: { items: ["selfie_video"] } };
  assert.equal(hasUsableVideo({ ...asked, evidence: video("2026-12-23T09:00:00Z") }), false, "from before the officer asked");
  assert.equal(hasUsableVideo({ ...asked, evidence: video("2026-12-23T11:00:00Z") }), true);
  assert.equal(hasUsableVideo({ status: "draft", evidence: video("2026-12-01T00:00:00Z") }), true);
  assert.ok(missingForSubmit({ kind: "professional" }, { video: "required" }).includes("selfieVideo"));
  assert.ok(!missingForSubmit({ kind: "professional" }, { video: "optional" }).includes("selfieVideo"));
  assert.equal(evidenceExtension({ type: "video/webm", name: "" }), "webm");
});

test("the profile header shows an invitation first, then the application, then the badge", () => {
  const now = Date.parse("2026-12-23T00:00:00Z");
  const invite = (kind, extra = {}) => ({ id: kind, kind, status: "active", expiresAt: "2027-01-20T00:00:00Z", ...extra });
  assert.equal(profileVerificationEntry(null, now), null);
  assert.equal(profileVerificationEntry({ invitations: [], applications: [], credentials: [] }, now), null, "not invited: nothing");
  // Invited to both: the general one leads.
  assert.deepEqual(profileVerificationEntry({ invitations: [invite("professional", { suggestedSector: "ngo" }), invite("standard")] }, now), { type: "invitation", invitationId: "standard", away: false, category: "standard" });
  assert.deepEqual(profileVerificationEntry({ invitations: [invite("professional", { suggestedSector: "ngo" })] }, now), { type: "invitation", invitationId: "professional", away: false, category: "ngo" });
  assert.equal(profileVerificationEntry({ invitations: [invite("standard", { expiresAt: "2026-12-01T00:00:00Z" })] }, now), null, "expired");
  const applications = [{ kind: "standard", status: "under_review" }];
  assert.deepEqual(profileVerificationEntry({ applications }, now), { type: "application", status: "under_review", category: "standard" });
  const credentials = [{ kind: "standard", status: "active" }, { kind: "professional", status: "active", sector: "government" }];
  assert.deepEqual(profileVerificationEntry({ credentials }, now), { type: "badge", category: "government" });
  // Put away with Cancel: the next invitation, then the application, then a small reminder.
  const both = [invite("professional", { suggestedSector: "ngo" }), invite("standard")];
  assert.equal(profileVerificationEntry({ invitations: both }, now, ["standard"]).invitationId, "professional");
  assert.equal(profileVerificationEntry({ invitations: both, applications }, now, ["standard", "professional"]).type, "application");
  assert.deepEqual(profileVerificationEntry({ invitations: [invite("standard")] }, now, ["standard"]), { type: "invitation", invitationId: "standard", away: true, category: "standard" });
  // A declined application stays reachable, for the appeal.
  assert.equal(profileVerificationEntry({ applications: [{ kind: "standard", status: "rejected" }] }, now).type, "badge");
});

test("the profile menu leads to Verification only when there is something there", () => {
  assert.equal(hasVerificationRecord(null), false);
  assert.equal(hasVerificationRecord({ applications: [], credentials: [], invitations: [{ id: "i1" }] }), false, "an invitation shows on the cover");
  assert.equal(hasVerificationRecord({ applications: [{ id: "a1", status: "draft" }] }), true);
  assert.equal(hasVerificationRecord({ credentials: [{ id: "c1", status: "active" }] }), true);
});
