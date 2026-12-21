import assert from "node:assert/strict";
import test from "node:test";

import { celebrationFirstName, isCelebrationNotification } from "./verificationCelebration.js";

test("only direct-grant notifications marked to celebrate start the card", () => {
  assert.equal(isCelebrationNotification({ notification_type: "verification_direct_granted", action_data: { celebrate: true } }), true);
  assert.equal(isCelebrationNotification({ notification_type: "verification_direct_granted", action_data: {} }), false);
  assert.equal(isCelebrationNotification({ notification_type: "verification_approved", action_data: { celebrate: true } }), false);
  assert.equal(isCelebrationNotification(null), false);
});

test("first name comes from the server greeting", () => {
  assert.equal(celebrationFirstName("Hello Zainab, KunThai has independently confirmed..."), "Zainab");
  assert.equal(celebrationFirstName("Hello there, KunThai has..."), "");
  assert.equal(celebrationFirstName("Something else"), "");
});
