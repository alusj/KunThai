import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  finishGoogleDirectSignIn,
  googleDirectAvailable,
  isNativeGoogleReturn,
  parseGoogleWebReturn,
  parseNativeGoogleReturn,
  prepareGoogleDirectSignIn,
} from "./googleDirectSignIn.js";

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

function fakeSupabase({ error = null, session = { access_token: "t" } } = {}) {
  const calls = [];
  return {
    calls,
    auth: {
      signInWithIdToken: async (args) => {
        calls.push(args);
        return error ? { data: {}, error } : { data: { session }, error: null };
      },
    },
  };
}

test("only on kunthai.app or in the phone app, and only with a client ID", () => {
  assert.equal(googleDirectAvailable({ clientId: "", native: true }), false);
  assert.equal(googleDirectAvailable({ clientId: "id", native: true }), true);
  assert.equal(googleDirectAvailable({ clientId: "id", origin: "https://kunthai.app" }), true);
  assert.equal(googleDirectAvailable({ clientId: "id", origin: "https://kunthai-git-x.vercel.app" }), false);
  assert.equal(googleDirectAvailable({ clientId: "id", origin: "http://localhost:5173" }), false);
});

test("Google gets the hashed nonce; Supabase gets the raw one, once", async () => {
  globalThis.localStorage = memoryStorage();
  const url = new URL(await prepareGoogleDirectSignIn({ native: true, clientId: "id", prompt: "select_account" }));
  assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(url.searchParams.get("redirect_uri"), "https://kunthai.app/api/google-return");
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("client_id"), "id");
  const state = url.searchParams.get("state");
  assert.match(state, /^n\.[0-9a-f]{48}$/);

  const supabase = fakeSupabase();
  const result = await finishGoogleDirectSignIn(supabase, { state, idToken: "a.b.c" });
  assert.equal(result.status, "success");
  const { nonce, provider, token } = supabase.calls[0];
  assert.equal(provider, "google");
  assert.equal(token, "a.b.c");
  assert.equal(createHash("sha256").update(nonce).digest("hex"), url.searchParams.get("nonce"));

  // The same state cannot be used twice.
  const again = await finishGoogleDirectSignIn(supabase, { state, idToken: "a.b.c" });
  assert.equal(again.status, "error");
  assert.equal(supabase.calls.length, 1);
});

test("a state that does not match is refused without calling Supabase", async () => {
  globalThis.localStorage = memoryStorage();
  await prepareGoogleDirectSignIn({ native: false, clientId: "id" });
  const supabase = fakeSupabase();
  const result = await finishGoogleDirectSignIn(supabase, { state: "w.other", idToken: "a.b.c" });
  assert.equal(result.status, "error");
  assert.equal(supabase.calls.length, 0);
});

test("a cancelled chooser is a cancel, and Supabase errors are explained", async () => {
  globalThis.localStorage = memoryStorage();
  let state = new URL(await prepareGoogleDirectSignIn({ native: false, clientId: "id" })).searchParams.get("state");
  assert.equal((await finishGoogleDirectSignIn(fakeSupabase(), { state, error: "access_denied" })).status, "cancelled");

  state = new URL(await prepareGoogleDirectSignIn({ native: false, clientId: "id" })).searchParams.get("state");
  const failed = await finishGoogleDirectSignIn(
    fakeSupabase({ error: { message: "Database error saving new user" } }),
    { state, idToken: "a.b.c" },
  );
  assert.equal(failed.status, "error");
  assert.match(failed.message, /already used by another KunThai account/);
});

test("return addresses are read back correctly", () => {
  assert.deepEqual(parseGoogleWebReturn("https://kunthai.app/#google_state=w.x&google_id_token=a.b.c"), {
    state: "w.x",
    idToken: "a.b.c",
    error: "",
  });
  assert.equal(parseGoogleWebReturn("https://kunthai.app/#kunthai-profile-abc"), null);
  assert.equal(isNativeGoogleReturn("app.kunthai.mobile://auth/callback/google?state=n.x&id_token=a.b.c"), true);
  assert.equal(isNativeGoogleReturn("app.kunthai.mobile://auth/callback?code=1"), false);
  assert.equal(isNativeGoogleReturn("app.kunthai.mobile://auth/callback/googleX"), false);
  assert.deepEqual(parseNativeGoogleReturn("app.kunthai.mobile://auth/callback/google?state=n.x&error=access_denied"), {
    state: "n.x",
    idToken: "",
    error: "access_denied",
  });
});
