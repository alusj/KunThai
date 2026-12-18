import assert from "node:assert/strict";
import test from "node:test";

import {
  clearPendingOnboardingDone,
  isSignedOutError,
  onboardingDoneMetadata,
  readPendingOnboardingDone,
  writePendingOnboardingDone,
} from "./onboardingDone.js";

function memoryStore() {
  const items = new Map();
  return {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: (key) => items.delete(key),
    size: () => items.size,
  };
}

test("the last screen writes only its choices and the done mark", () => {
  assert.deepEqual(onboardingDoneMetadata({ interests: ["rides", "", 3, "shopping"], primarySurface: "transport" }), {
    interests: ["rides", "shopping"],
    primary_surface: "transport",
    onboarding_complete: true,
    onboarding_step: 4,
  });
});

test("skipping, or an unknown first screen, opens Explore", () => {
  assert.equal(onboardingDoneMetadata({}).primary_surface, "explore");
  assert.equal(onboardingDoneMetadata({ primarySurface: "admin" }).primary_surface, "explore");
  assert.deepEqual(onboardingDoneMetadata({ interests: null }).interests, []);
});

test("only a sign-in that is gone stops the person", () => {
  assert.equal(isSignedOutError({ status: 401 }), true);
  assert.equal(isSignedOutError({ status: 403 }), true);
  assert.equal(isSignedOutError({ code: "session_not_found" }), true);
  assert.equal(isSignedOutError({ name: "AuthSessionMissingError" }), true);
  assert.equal(isSignedOutError(new Error("No active session.")), true);
  // No connection, a timeout, the server restricted or down: let them in.
  assert.equal(isSignedOutError(new TypeError("Failed to fetch")), false);
  assert.equal(isSignedOutError(new Error("Request timed out. Please try again.")), false);
  assert.equal(isSignedOutError({ status: 402 }), false);
  assert.equal(isSignedOutError({ status: 503 }), false);
  assert.equal(isSignedOutError({ name: "AuthRetryableFetchError", status: 0 }), false);
  assert.equal(isSignedOutError(null), false);
});

test("waiting choices are kept per account and cleared once saved", () => {
  const store = memoryStore();
  const metadata = onboardingDoneMetadata({ interests: ["nearby"], primarySurface: "marketplace" });
  assert.equal(writePendingOnboardingDone("user-a", metadata, store), true);
  assert.deepEqual(readPendingOnboardingDone("user-a", store), metadata);
  // Another account on the same phone never picks them up.
  assert.equal(readPendingOnboardingDone("user-b", store), null);
  clearPendingOnboardingDone("user-a", store);
  assert.equal(readPendingOnboardingDone("user-a", store), null);
  assert.equal(store.size(), 0);
});

test("broken or foreign stored values are ignored", () => {
  const store = memoryStore();
  store.setItem("kunthai-onboarding-done-pending:user-a", "{not json");
  assert.equal(readPendingOnboardingDone("user-a", store), null);
  store.setItem("kunthai-onboarding-done-pending:user-a", JSON.stringify({ onboarding_complete: false }));
  assert.equal(readPendingOnboardingDone("user-a", store), null);
  assert.equal(readPendingOnboardingDone("", store), null);
  assert.equal(readPendingOnboardingDone("user-a", null), null);
});
