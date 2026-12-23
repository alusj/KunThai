import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import {
  CHECKLISTS,
  SOURCE_METHODS,
  approvalProblem,
  checklistComplete,
  credentialActionsFor,
  needsSecondApproval,
  settingsChanges,
  sourcesProblem,
  waitingDays,
} from "./exploreVerificationRules.js";

const sql = fs.readFileSync(new URL("../../supabase/migrations/20261221130200_explore_verification_officers.sql", import.meta.url), "utf8");

function sqlArray(path) {
  const match = new RegExp(`when '${path}' then array\\[([^\\]]+)\\]`).exec(sql);
  return [...match[1].matchAll(/'([a-z_]+)'/g)].map((item) => item[1]);
}

test("checklists match the database exactly", () => {
  assert.deepEqual(CHECKLISTS.standard.map(([key]) => key), sqlArray("standard"));
  assert.deepEqual(CHECKLISTS.professional.map(([key]) => key), sqlArray("professional"));
});

test("confirmation methods match the database", () => {
  const block = /\(item ->> 'method'\) not in \(([^)]+)\)/.exec(sql)[1];
  const methods = [...block.matchAll(/'([a-z_]+)'/g)].map((item) => item[1]);
  assert.deepEqual(SOURCE_METHODS.map(([key]) => key), methods);
});

const allTicked = (kind) => Object.fromEntries(CHECKLISTS[kind].map(([key]) => [key, true]));

test("standard approval needs every checklist item", () => {
  const app = { kind: "standard", status: "under_review" };
  assert.equal(checklistComplete(app, {}), false);
  assert.match(approvalProblem(app, { checklist: { identity_document_reviewed: true } }), /checklist/);
  assert.equal(approvalProblem(app, { checklist: allTicked("standard") }), "");
  assert.match(approvalProblem({ ...app, status: "approved" }, { checklist: allTicked("standard") }), /not waiting/);
});

test("professional approval needs an independent source, consent and no open correction", () => {
  const app = { kind: "professional", sector: "private", status: "submitted", public_display_consent_at: "2026-12-01" };
  const checklist = allTicked("professional");
  assert.match(approvalProblem(app, { checklist, sources: [] }), /Record how/);
  assert.match(approvalProblem(app, { checklist, sources: [{ method: "other", detail: "Looked at the letter" }] }), /independent/);
  assert.match(approvalProblem(app, { checklist, sources: [{ method: "official_website", detail: "abc" }] }), /short description/);
  const sources = [{ method: "official_website", detail: "Named on rokelbank.sl/team" }];
  assert.equal(approvalProblem(app, { checklist, sources }), "");
  assert.match(approvalProblem({ ...app, public_display_consent_at: null }, { checklist, sources }), /agreed/);
  assert.match(approvalProblem({ ...app, correction_status: "proposed" }, { checklist, sources }), /correction/);
  assert.equal(sourcesProblem(sources), "");
});

test("only government professional approvals need a second officer", () => {
  assert.equal(needsSecondApproval({ kind: "professional", sector: "government" }), true);
  assert.equal(needsSecondApproval({ kind: "professional", sector: "ngo" }), false);
  assert.equal(needsSecondApproval({ kind: "standard" }), false);
});

test("badge actions follow status, permission and pending revocations", () => {
  const all = () => true;
  assert.deepEqual(credentialActionsFor({ status: "active" }, all).map((item) => item.key), ["request_reverification", "suspend", "revoke"]);
  assert.deepEqual(credentialActionsFor({ status: "suspended" }, all).map((item) => item.key), ["reinstate", "revoke"]);
  assert.deepEqual(credentialActionsFor({ status: "revoked" }, all), []);
  assert.deepEqual(credentialActionsFor({ status: "active", awaitingSecondApproval: true }, all), []);
  const officer = (permission) => permission !== "explore_verification.revoke";
  assert.ok(!credentialActionsFor({ status: "active" }, officer).some((item) => item.key === "revoke"));
});

test("settings changes keep only valid edits", () => {
  assert.deepEqual(settingsChanges({ positionWords: 3, positionChars: 20 }, { positionWords: "4", positionChars: "20" }), { error: "", changes: { positionWords: 4 } });
  assert.match(settingsChanges({}, { positionWords: "2.5" }).error, /whole numbers/);
  assert.match(settingsChanges({}, { legacyReconfirmDays: "0" }).error, /whole numbers/);
});

test("waiting days", () => {
  assert.equal(waitingDays("2026-12-18T00:00:00Z", Date.parse("2026-12-21T12:00:00Z")), 3);
  assert.equal(waitingDays(null), 0);
});

test("direct checklist and reasons match the database", async () => {
  const { DIRECT_REASONS } = await import("./exploreVerificationRules.js");
  assert.deepEqual(CHECKLISTS.direct.map(([key]) => key), sqlArray("direct"));
  const block = /p_reason_code not in \(([^)]+)\)/.exec(sql)[1];
  assert.deepEqual(DIRECT_REASONS.map(([key]) => key), [...block.matchAll(/'([a-z_]+)'/g)].map((item) => item[1]));
});

test("direct verification form rules", async () => {
  const { cleanEvidenceLinks, directProblem, invalidEvidenceLinks } = await import("./exploreVerificationRules.js");
  assert.deepEqual(cleanEvidenceLinks(["https://a.org/x", " https://a.org/x ", "http://b.org", "nope", ""]), ["https://a.org/x"]);
  assert.deepEqual(invalidEvidenceLinks(["http://b.org", "https://ok.org"]), ["http://b.org"]);
  const account = { userId: "u", standardStatus: null };
  const checklist = Object.fromEntries(CHECKLISTS.direct.map(([key]) => [key, true]));
  const form = { reasonCode: "authentic_account", links: ["https://news.example/profile"], notes: "", checklist, confirmed: true };
  assert.equal(directProblem(account, form), "");
  assert.match(directProblem({ ...account, isMe: true }, form), /own account/);
  assert.match(directProblem({ ...account, standardStatus: "active" }, form), /already has standard/);
  assert.match(directProblem({ ...account, professionalStatus: "active" }, form), /professional badge/);
  assert.match(directProblem(account, { ...form, reasonCode: "other", reasonText: "short" }), /Explain/);
  assert.match(directProblem(account, { ...form, links: [], notes: "too short" }), /evidence/);
  assert.equal(directProblem(account, { ...form, links: [], notes: "Confirmed on her verified label website and press kit." }), "");
  assert.match(directProblem(account, { ...form, links: ["http://insecure.example"] }), /https/);
  assert.match(directProblem(account, { ...form, checklist: {} }), /checklist/);
  assert.match(directProblem(account, { ...form, confirmed: false }), /Confirm/);
});

test("invitation skip reasons match the database", async () => {
  const rules = await import("./exploreVerificationRules.js");
  const skipped = [...sql.matchAll(/then '([a-z_]+)'/g)].map((match) => match[1]);
  const createFn = sql.slice(sql.indexOf("admin_explore_verification_create_invitations"), sql.indexOf("admin_explore_verification_manage_invitation"));
  const reasons = [...createFn.matchAll(/then '([a-z_]+)'/g)].map((match) => match[1]);
  assert.ok(skipped.length);
  assert.deepEqual([...new Set(reasons)].sort(), Object.keys(rules.INVITATION_SKIP_REASONS).sort());
});

test("invitation form rules", async () => {
  const { invitationProblem, canResendInvitation, invitationMessageHasLink, inviteEligibilityNote, percent } = await import("./exploreVerificationRules.js");
  const settings = { invitationBatchMax: 2, invitationValidityDays: [7, 14] };
  const form = { kind: "standard", recipients: [{ userId: "a" }], validDays: 14, message: "" };
  assert.equal(invitationProblem(form, settings), "");
  assert.match(invitationProblem({ ...form, recipients: [] }, settings), /at least one/);
  assert.match(invitationProblem({ ...form, recipients: [{}, {}, {}] }, settings), /at most 2/);
  assert.match(invitationProblem({ ...form, validDays: 30 }, settings), /how long/);
  assert.match(invitationProblem({ ...form, kind: "professional", sector: "army" }, settings), /category/);
  assert.equal(invitationProblem({ ...form, kind: "professional", sector: "" }, settings), "");
  assert.equal(invitationProblem({ ...form, kind: "both", sector: "" }, settings), "");
  assert.match(invitationProblem({ ...form, kind: "both", sector: "army" }, settings), /category/);
  assert.equal(invitationMessageHasLink("see www.example.com"), true);
  assert.equal(invitationMessageHasLink("Well done"), false);
  assert.match(inviteEligibilityNote({ standardStatus: "active" }, "standard"), /Already verified/);
  assert.equal(inviteEligibilityNote({ standardStatus: "active" }, "professional"), "");
  const now = Date.parse("2026-12-21T12:00:00Z");
  const open = { status: "active", expiresAt: "2026-12-30T00:00:00Z", lastSentAt: "2026-12-19T00:00:00Z" };
  assert.equal(canResendInvitation(open, now), true);
  assert.equal(canResendInvitation({ ...open, lastSentAt: "2026-12-21T06:00:00Z" }, now), false);
  assert.equal(canResendInvitation({ ...open, expiresAt: "2026-12-20T00:00:00Z" }, now), false);
  assert.equal(percent(1, 4), "25%");
  assert.equal(percent(1, 0), "—");
});

test("re-confirmation rules", async () => {
  const { reconfirmProblem, daysUntil, REVIEW_REASONS } = await import("./exploreVerificationRules.js");
  const lifecycle = fs.readFileSync(new URL("../../supabase/migrations/20261221130600_explore_verification_lifecycle.sql", import.meta.url), "utf8");
  for (const reason of Object.keys(REVIEW_REASONS)) assert.ok(lifecycle.includes(`'${reason}'`), reason);
  const row = { reason: "legacy", isMe: false, pendingRevocation: false };
  assert.equal(reconfirmProblem(row, "Checked with the owner by phone."), "");
  assert.match(reconfirmProblem(row, "ok"), /sentence/);
  assert.match(reconfirmProblem({ ...row, isMe: true }, "Checked with the owner by phone."), /own/);
  assert.match(reconfirmProblem({ ...row, reason: "renewal" }, "Checked with the owner by phone."), /applying/);
  assert.match(reconfirmProblem({ ...row, pendingRevocation: true }, "Checked with the owner by phone."), /second officer/);
  const now = Date.parse("2026-12-21T00:00:00Z");
  assert.equal(daysUntil("2026-12-24T00:00:00Z", now), 3);
  assert.equal(daysUntil("2026-12-18T00:00:00Z", now), -3);
  assert.equal(daysUntil("", now), null);
});

test("email invitation form rules match the database", async () => {
  const { emailInvitationProblem } = await import("./exploreVerificationRules.js");
  const external = fs.readFileSync(new URL("../../supabase/migrations/20261221130700_explore_verification_external_invitations.sql", import.meta.url), "utf8");
  assert.ok(external.includes("'^[a-z0-9._%+''-]+@[a-z0-9-]+(\\.[a-z0-9-]+)*\\.[a-z]{2,}$'"));
  const settings = { invitationValidityDays: [7, 14] };
  const form = { kind: "standard", name: "Mariama Sesay", email: "Mariama@Example.org", validDays: 14, message: "" };
  assert.equal(emailInvitationProblem(form, settings), "");
  assert.match(emailInvitationProblem({ ...form, name: "M" }, settings), /name/);
  assert.match(emailInvitationProblem({ ...form, email: "mariama@" }, settings), /valid email/);
  assert.match(emailInvitationProblem({ ...form, email: "a b@c.org" }, settings), /valid email/);
  assert.match(emailInvitationProblem({ ...form, validDays: 30 }, settings), /how long/);
});

test("a team admin only gets their own section; verified accounts need a second admin", async () => {
  const { accountControlLimits, verifiedActionParts, NAME_REASON_LABELS } = await import("./exploreVerificationRules.js");
  const team = accountControlLimits({ verified: true, wholeAccount: false, sectors: ["transport"] });
  assert.deepEqual(team.statuses, ["active", "warned", "restricted"]);
  assert.deepEqual(team.sectors, ["transport"]);
  assert.equal(team.needsSecondAdmin("restricted"), true);
  assert.equal(team.needsSecondAdmin("active"), false);
  const chief = accountControlLimits({ verified: false, wholeAccount: true, sectors: [] });
  assert.ok(chief.statuses.includes("banned") && !chief.needsSecondAdmin("banned"));
  assert.deepEqual(verifiedActionParts({ status: "restricted", sectors: ["transport"] }), ["Restrict", "UrRide"]);

  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../../supabase/migrations/20261223170000_explore_verified_name_changes.sql", import.meta.url), "utf8");
  const reasons = new Set([...sql.matchAll(/'instant', (?:true|false), 'reason', '([a-z_]+)'/g)].map((match) => match[1]));
  reasons.delete("free");
  assert.deepEqual([...reasons].sort(), Object.keys(NAME_REASON_LABELS).sort());
});
