import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("./nameChangeService.js", import.meta.url), "utf8");
const { heldNameChange, nameReasonReady, onlyNameEdited, unchangedFields } = await import(`data:text/javascript,${encodeURIComponent(source.replace(/^import .*$/m, "const supabase = {};"))}`);

test("a name the server kept back shows the old name and photo", () => {
  const updated = { displayName: "Bank Support", avatarUrl: "new.jpg" };
  assert.deepEqual(heldNameChange(updated, { display_name: "Ama Cole", avatar_url: "old.jpg" }),
    { askedName: "Bank Support", displayName: "Ama Cole", avatarUrl: "old.jpg" });
  assert.equal(heldNameChange(updated, { display_name: "Bank Support", avatar_url: "new.jpg" }), null);
  assert.equal(heldNameChange(updated, null), null);
});

test("a reason needs ten real characters, not spaces", () => {
  assert.equal(nameReasonReady("I married"), false);
  assert.equal(nameReasonReady("a          b"), false);
  assert.equal(nameReasonReady("I got married"), true);
});

test("keeping the old name still saves the other edits", () => {
  const links = [];
  const profile = { displayName: "Ama Cole", bio: "", avatarUrl: "a.jpg", socialLinks: links };
  assert.equal(onlyNameEdited({ ...profile, displayName: "Bank" }, profile), true);
  assert.equal(onlyNameEdited({ ...profile, displayName: "Bank", bio: "Hi" }, profile), false);
  assert.deepEqual(unchangedFields({ ...profile, bio: "Hi" }, profile), ["displayName", "avatarUrl"]);
  assert.deepEqual(unchangedFields({ ...profile, avatarUrl: "b.jpg" }, profile), ["displayName"]);
});
