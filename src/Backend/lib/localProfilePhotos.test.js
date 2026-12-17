import assert from "node:assert/strict";
import test from "node:test";
import { localProfilePhotoUrl, rememberLocalProfilePhoto } from "./localProfilePhotos.js";

test("a saved avatar or cover displays its uploaded bytes before the public copy loads", async () => {
  const avatar = "https://media.example/first.png";
  const cover = "https://media.example/cover.jpg";
  const nextAvatar = "https://media.example/second.png";
  rememberLocalProfilePhoto("profile", avatar, new Blob(["avatar"]));
  rememberLocalProfilePhoto("profile-cover", cover, new Blob(["cover"]));
  const firstPreview = localProfilePhotoUrl(avatar);
  assert.equal(await (await fetch(firstPreview)).text(), "avatar");
  rememberLocalProfilePhoto("profile", nextAvatar, new Blob(["replacement"]));
  assert.equal(localProfilePhotoUrl(avatar), "");
  await assert.rejects(fetch(firstPreview), TypeError);
  assert.equal(await (await fetch(localProfilePhotoUrl(nextAvatar))).text(), "replacement");
  assert.equal(await (await fetch(localProfilePhotoUrl(cover))).text(), "cover");
  assert.equal(localProfilePhotoUrl(""), "");
});
