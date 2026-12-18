import assert from "node:assert/strict";
import { test } from "node:test";

import { isFacebookPhotoUrl, lastSignInProvider } from "./facebookPhotoUrl.js";

test("only Facebook's photo hosts count as Facebook photos", () => {
  assert.equal(isFacebookPhotoUrl("https://platform-lookaside.fbsbx.com/platform/profilepic/?asid=1"), true);
  assert.equal(isFacebookPhotoUrl("https://scontent-lhr8-1.xx.fbcdn.net/v/t39/p320x320/a.jpg"), true);
  assert.equal(isFacebookPhotoUrl("http://scontent.xx.fbcdn.net/a.jpg"), false);
  assert.equal(isFacebookPhotoUrl("https://fbcdn.net.example.com/a.jpg"), false);
  assert.equal(isFacebookPhotoUrl("https://x.supabase.co/storage/v1/object/public/explore-media/u/profile-facebook.jpg"), false);
  assert.equal(isFacebookPhotoUrl("data:image/jpeg;base64,AAAA"), false);
  assert.equal(isFacebookPhotoUrl(""), false);
  assert.equal(isFacebookPhotoUrl(null), false);
});

test("the provider used last is the identity signed in most recently", () => {
  const user = {
    identities: [
      { provider: "google", last_sign_in_at: "2026-12-01T10:00:00Z" },
      { provider: "facebook", last_sign_in_at: "2026-12-17T09:00:00Z" },
      { provider: "email", last_sign_in_at: "2026-11-01T10:00:00Z" },
    ],
  };
  assert.equal(lastSignInProvider(user), "facebook");
  assert.equal(lastSignInProvider({ identities: [] }), "");
  assert.equal(lastSignInProvider(null), "");
});
