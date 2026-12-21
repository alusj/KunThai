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
