import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import test from "node:test";

import { savedAuthenticatorId, twoFactorAnswerFrom } from "./twoFactorSavedAnswer.js";

const token = (payload) => `h.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.s`;
const saved = (aal, factors, id = "person") => JSON.stringify({ access_token: token({ aal, name: "Åsa 名" }), user: { id, factors } });
const verified = { id: "factor-1", status: "verified", factor_type: "totp" };

test("the saved sign-in says at once whether the code is still owed", () => {
  assert.equal(twoFactorAnswerFrom(saved("aal1", [verified]), "person"), "required");
  assert.equal(twoFactorAnswerFrom(saved("aal2", [verified]), "person"), "open");
  assert.equal(twoFactorAnswerFrom(saved("aal1", undefined), "person"), "open");
  assert.equal(twoFactorAnswerFrom(saved("aal1", [{ ...verified, status: "unverified" }]), "person"), "open");
});

test("no answer without this account's own readable sign-in", () => {
  assert.equal(twoFactorAnswerFrom(saved("aal1", [verified], "someone-else"), "person"), "");
  assert.equal(twoFactorAnswerFrom("", "person"), "");
  assert.equal(twoFactorAnswerFrom("not json", "person"), "");
  assert.equal(twoFactorAnswerFrom(JSON.stringify({ access_token: "broken", user: { id: "person" } }), "person"), "");
  assert.equal(twoFactorAnswerFrom(saved("aal1", [verified]), ""), "");
});

test("the authenticator's id comes from the saved sign-in", () => {
  assert.equal(savedAuthenticatorId(saved("aal1", [{ ...verified, id: "phone", factor_type: "phone" }, verified]), "person"), "factor-1");
  assert.equal(savedAuthenticatorId(saved("aal1", []), "person"), "");
});

test("the code screen can only be left with a code: the app never goes back from it by itself", () => {
  const app = readFileSync(new URL("../../App.jsx", import.meta.url), "utf8");
  const gate = readFileSync(new URL("../../components/auth/TwoFactorGate.jsx", import.meta.url), "utf8");
  const required = app.indexOf('twoFactorStatus === "required"');
  assert.ok(required > 0 && required < app.indexOf("!onboardingChecked || onboardingLoading || twoFactorStatus"));
  assert.doesNotMatch(gate, /setTimeout|startupLooksOffline|onDeferred/);
});
