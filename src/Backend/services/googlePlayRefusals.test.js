import assert from "node:assert/strict";
import test from "node:test";

import { isRetainedRefusal, shouldConsumeAfterRefusal } from "./googlePlayRefusals.js";

test("only a purchase Google cancelled or refunded is consumed after a refusal", () => {
  assert.equal(shouldConsumeAfterRefusal("revoked"), true);
  // These stay unconsumed, so they are retried and, if never credited,
  // Google Play refunds them by itself.
  for (const code of ["invalid_purchase", "unknown_product", "wrong_account", "pending", "", undefined]) {
    assert.equal(shouldConsumeAfterRefusal(code), false, String(code));
  }
});

test("refusals that won't change are kept for the next start, not resent on every resume", () => {
  for (const code of ["invalid_purchase", "unknown_product", "wrong_account"]) assert.equal(isRetainedRefusal(code), true, code);
  for (const code of ["revoked", "pending", ""]) assert.equal(isRetainedRefusal(code), false, code);
});
