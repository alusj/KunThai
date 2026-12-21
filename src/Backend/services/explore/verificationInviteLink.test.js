import assert from "node:assert/strict";
import test from "node:test";

import { parseVerificationInviteToken } from "./verificationInviteLink.js";

test("reads only a well-formed invitation token from the link", () => {
  const token = "a".repeat(43);
  assert.equal(parseVerificationInviteToken(`https://kunthai.app/?verify_invite=${token}`), token);
  assert.equal(parseVerificationInviteToken(`https://kunthai.app/?kt_ref=x&verify_invite=${token}#urfeed`), token);
  assert.equal(parseVerificationInviteToken("https://kunthai.app/?verify_invite=short"), "");
  assert.equal(parseVerificationInviteToken(`https://kunthai.app/?verify_invite=${"a".repeat(40)}%3Cscript`), "");
  assert.equal(parseVerificationInviteToken("not a url"), "");
});

test("server claim problems map to translated messages", async () => {
  const { claimProblemKey } = await import("./verificationInviteLink.js");
  assert.deepEqual(claimProblemKey("This invitation was sent to ma*****@example.org. Sign in with the account that uses that email, or add and confirm it on your account."),
    ["exploreVerification.linkWrongEmail", { email: "ma*****@example.org" }]);
  assert.deepEqual(claimProblemKey("Confirm your email address first, then open the link again."), ["exploreVerification.linkConfirmEmail"]);
  assert.deepEqual(claimProblemKey("This invitation has already been used."), ["exploreVerification.linkUsed"]);
  assert.deepEqual(claimProblemKey("This invitation link is not valid. It may have been replaced by a newer email."), ["exploreVerification.linkInvalid"]);
  assert.deepEqual(claimProblemKey("This invitation is no longer open."), ["exploreVerification.linkClosed"]);
  assert.equal(claimProblemKey("You already have an open invitation of this kind in Account Verification."), null);
});

test("a link sent to another email is kept for the right account only", async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const link = await import("./verificationInviteLink.js");
  const token = "b".repeat(43);
  link.captureVerificationInviteFromUrl(`https://kunthai.app/?verify_invite=${token}`);
  assert.equal(link.readPendingVerificationInvite("wrong"), token);
  link.markVerificationInviteWrongAccount("wrong");
  assert.equal(link.readPendingVerificationInvite("wrong"), "");
  assert.equal(link.readPendingVerificationInvite("right"), token);
  link.clearPendingVerificationInvite();
  assert.equal(link.readPendingVerificationInvite("right"), "");
  delete globalThis.localStorage;
});
