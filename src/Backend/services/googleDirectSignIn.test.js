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

async function linkReturn({ status = 200, body = {}, signedInAs = "me" } = {}) {
  globalThis.localStorage = memoryStorage();
  const url = new URL(await prepareGoogleDirectSignIn({ native: true, clientId: "id", linkUserId: "me" }));
  const supabase = fakeSupabase();
  const sessions = [];
  supabase.auth.getSession = async () => ({ data: { session: signedInAs ? { access_token: "mine", user: { id: signedInAs } } : null } });
  supabase.auth.setSession = async (session) => { sessions.push(session); return { error: null }; };
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (address, options) => {
    sent.push({ address, headers: options.headers, body: JSON.parse(options.body) });
    return new Response(JSON.stringify(body), { status });
  };
  try {
    const result = await finishGoogleDirectSignIn(supabase, { state: url.searchParams.get("state"), idToken: "a.b.c" });
    return { result, sent, sessions, signIns: supabase.calls.length, hashedNonce: url.searchParams.get("nonce") };
  } finally {
    globalThis.fetch = realFetch;
  }
}

test("linking Google adds it to the signed-in account and never signs in as someone else", async () => {
  const done = await linkReturn({ body: { access_token: "new", refresh_token: "r", user: { id: "me" } } });
  assert.deepEqual(done.result, { status: "success" });
  assert.equal(done.signIns, 0);
  assert.match(done.sent[0].address, /\/auth\/v1\/token\?grant_type=id_token$/);
  assert.equal(done.sent[0].headers.Authorization, "Bearer mine");
  assert.equal(done.sent[0].body.link_identity, true);
  assert.equal(done.sent[0].body.id_token, "a.b.c");
  assert.equal(createHash("sha256").update(done.sent[0].body.nonce).digest("hex"), done.hashedNonce);
  assert.deepEqual(done.sessions, [{ access_token: "new", refresh_token: "r" }]);

  // Another account's session in the answer is never taken over.
  assert.equal((await linkReturn({ body: { access_token: "x", refresh_token: "r", user: { id: "other" } } })).sessions.length, 0);
});

test("linking stops when nobody, or someone else, is signed in by then", async () => {
  for (const signedInAs of ["", "other"]) {
    const stopped = await linkReturn({ signedInAs });
    assert.equal(stopped.result.status, "error");
    assert.equal(stopped.sent.length, 0);
    assert.equal(stopped.signIns, 0);
  }
});

test("a Google account that is taken is explained; one already linked here is fine", async () => {
  const taken = await linkReturn({ status: 422, body: { error_code: "identity_already_exists", msg: "Identity is already linked to another user" } });
  assert.equal(taken.result.status, "error");
  assert.match(taken.result.message, /already connected to another KunThai account/);
  const mine = await linkReturn({ status: 422, body: { error_code: "identity_already_exists", msg: "Identity is already linked" } });
  assert.equal(mine.result.status, "success");
});
