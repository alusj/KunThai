import assert from "node:assert/strict";
import test from "node:test";

import {
  googleReturnLocation,
  handleGoogleReturn,
  NATIVE_GOOGLE_RETURN,
  readGoogleReturnConfig,
} from "./googleReturn.js";

const NATIVE_STATE = "n.abcdefABCDEF0123456789";
const WEB_STATE = "w.abcdefABCDEF0123456789";
const ID_TOKEN = "aaa.bbb.ccc";
const ENV = { GOOGLE_WEB_CLIENT_ID: "client.apps.googleusercontent.com", GOOGLE_WEB_CLIENT_SECRET: "secret" };

function fakeFetch({ ok = true, body = { id_token: ID_TOKEN, access_token: "ya29.x" } } = {}) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    return { ok, json: async () => body };
  };
  return { impl, calls };
}

test("a phone sign-in goes back to the app's scheme with the ID token only", async () => {
  const { impl, calls } = fakeFetch();
  const location = await handleGoogleReturn({ query: { code: "4/abc", state: NATIVE_STATE }, env: ENV, fetchImpl: impl });
  assert.equal(location, `${NATIVE_GOOGLE_RETURN}?state=${NATIVE_STATE}&id_token=${ID_TOKEN}`);
  assert.ok(!location.includes("ya29"));
  const sent = new URLSearchParams(calls[0].init.body);
  assert.equal(calls[0].url, "https://oauth2.googleapis.com/token");
  assert.equal(sent.get("redirect_uri"), "https://kunthai.app/api/google-return");
  assert.equal(sent.get("grant_type"), "authorization_code");
  assert.equal(sent.get("code"), "4/abc");
});

test("a website sign-in goes back to kunthai.app's own page in the hash", async () => {
  const { impl } = fakeFetch();
  const location = await handleGoogleReturn({ query: { code: "4/abc", state: WEB_STATE }, env: ENV, fetchImpl: impl });
  assert.equal(location, `/#google_state=${WEB_STATE}&google_id_token=${ID_TOKEN}`);
});

test("a missing or odd state never redirects anywhere but the website", async () => {
  for (const state of ["", "x.abcdefABCDEF0123456789", "n.short", "n.abcdefABCDEF0123456789&evil=1", "https://evil.example"]) {
    const location = await handleGoogleReturn({ query: { code: "4/abc", state }, env: ENV, fetchImpl: fakeFetch().impl });
    assert.equal(location, "/#google_error=invalid_state");
  }
});

test("Google's own error and a cancelled chooser are passed back, cleaned", async () => {
  assert.equal(
    await handleGoogleReturn({ query: { error: "access_denied", state: NATIVE_STATE }, env: ENV }),
    `${NATIVE_GOOGLE_RETURN}?state=${NATIVE_STATE}&error=access_denied`,
  );
  assert.equal(
    googleReturnLocation({ state: WEB_STATE, error: "<script>" }),
    `/#google_state=${WEB_STATE}&google_error=server_error`,
  );
});

test("a refused code or a missing secret ends as an error, never a token", async () => {
  const refused = fakeFetch({ ok: false, body: { error: "invalid_grant" } });
  assert.equal(
    await handleGoogleReturn({ query: { code: "4/abc", state: WEB_STATE }, env: ENV, fetchImpl: refused.impl }),
    `/#google_state=${WEB_STATE}&google_error=invalid_grant`,
  );
  assert.equal(
    await handleGoogleReturn({ query: { code: "4/abc", state: WEB_STATE }, env: { GOOGLE_WEB_CLIENT_ID: "x" } }),
    `/#google_state=${WEB_STATE}&google_error=not_configured`,
  );
  const noToken = fakeFetch({ body: { access_token: "ya29.x" } });
  assert.equal(
    await handleGoogleReturn({ query: { code: "4/abc", state: WEB_STATE }, env: ENV, fetchImpl: noToken.impl }),
    `/#google_state=${WEB_STATE}&google_error=server_error`,
  );
});

test("the client ID can come from the website's own variable", () => {
  const config = readGoogleReturnConfig({ VITE_GOOGLE_WEB_CLIENT_ID: "id", GOOGLE_WEB_CLIENT_SECRET: "s" });
  assert.equal(config.clientId, "id");
  assert.equal(config.configured, true);
});
