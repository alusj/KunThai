import assert from "node:assert/strict";
import test from "node:test";

import { celebrationFirstName, isCelebrationNotification, verificationMomentKind } from "./verificationCelebration.js";

test("only direct-grant notifications marked to celebrate start the congratulations card", () => {
  assert.equal(verificationMomentKind({ notification_type: "verification_direct_granted", action_data: { celebrate: true } }), "celebration");
  assert.equal(isCelebrationNotification({ notification_type: "verification_direct_granted", action_data: {} }), false);
  assert.equal(isCelebrationNotification({ notification_type: "verification_approved", action_data: { celebrate: true } }), false);
  assert.equal(isCelebrationNotification(null), false);
});

test("open invitations start the invitation card; expired ones do not", () => {
  const now = Date.parse("2026-12-21T12:00:00Z");
  const row = (expiresAt) => ({ notification_type: "verification_invitation", action_data: { invitationId: "i1", expiresAt } });
  assert.equal(verificationMomentKind(row("2026-12-28T12:00:00Z"), now), "invitation");
  assert.equal(verificationMomentKind(row("2026-12-20T12:00:00Z"), now), "");
  assert.equal(verificationMomentKind({ notification_type: "verification_invitation", action_data: {} }, now), "");
});

test("first name comes from the invitation data or the server greeting", () => {
  assert.equal(celebrationFirstName("Hello Zainab, KunThai has independently confirmed..."), "Zainab");
  assert.equal(celebrationFirstName("Hello there, KunThai has..."), "");
  assert.equal(celebrationFirstName("Something else"), "");
  assert.equal(celebrationFirstName("KunThai has invited you", { firstName: "Yusuf" }), "Yusuf");
});
