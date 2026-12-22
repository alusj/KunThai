import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { kunthaiSheetUrl } from "./oauthSheetUrl.js";

const QUERY = "?provider=facebook&redirect_to=app.kunthai.mobile%3A%2F%2Fauth%2Fcallback&code_challenge=abc-_1&code_challenge_method=s256&auth_type=rerequest";
const SUPABASE = "https://gwiqnoymozmvzhfjvysy.supabase.co/auth/v1/authorize";

test("the sheet opens kunthai.app with the sign-in details unchanged", () => {
  assert.equal(kunthaiSheetUrl(SUPABASE + QUERY), `https://kunthai.app/auth/v1/authorize${QUERY}`);
});

test("any other address is left alone", () => {
  for (const url of [
    "https://other.supabase.co/auth/v1/authorize?provider=facebook",
    "https://gwiqnoymozmvzhfjvysy.supabase.co/auth/v1/callback?code=1",
    "not a url",
  ]) assert.equal(kunthaiSheetUrl(url), url);
});

test("vercel.json forwards that address to the Supabase project", () => {
  const { redirects } = JSON.parse(readFileSync(new URL("../../../vercel.json", import.meta.url), "utf8"));
  assert.deepEqual(redirects.find((entry) => entry.source === "/auth/v1/authorize"), {
    source: "/auth/v1/authorize",
    destination: SUPABASE,
    permanent: false,
  });
});
