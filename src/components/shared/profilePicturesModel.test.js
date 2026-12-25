import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { isPicture, isPictureFile, shownPicture } from "./profilePicturesModel.js";

test("only real pictures open full screen", () => {
  assert.ok(isPicture("https://media.example/logo.png"));
  assert.ok(isPicture("blob:abc"));
  assert.ok(!isPicture(""));
  assert.ok(!isPicture(null));
  assert.ok(!isPicture("AJ"));
  assert.ok(isPictureFile({ type: "image/jpeg" }));
  assert.ok(!isPictureFile({ type: "application/pdf" }));
  assert.ok(!isPictureFile(null));
});

test("a picked picture stays on screen while it saves and until the profile has it", () => {
  const saving = { subject: "shop-1", was: "old.png", url: "blob:new" };
  assert.equal(shownPicture("old.png", saving, "shop-1"), "blob:new");
  const saved = { ...saving, saved: "new.png" };
  assert.equal(shownPicture("old.png", saved, "shop-1"), "blob:new");
  assert.equal(shownPicture("new.png", saved, "shop-1"), "blob:new");
  // Changed again somewhere else: that one wins.
  assert.equal(shownPicture("newer.png", saved, "shop-1"), "newer.png");
  // Another shop never shows it.
  assert.equal(shownPicture("other.png", saved, "shop-2"), "other.png");
  assert.equal(shownPicture(undefined, null, "shop-1"), "");
});

test("the app and the UrRide database file name the same picture columns", () => {
  const sql = readFileSync(new URL("../../../supabase/migrations/20261230093700_urride_profile_pictures.sql", import.meta.url), "utf8");
  const read = (name) => readFileSync(new URL(`../services/${name}`, import.meta.url), "utf8");
  for (const [file, columns] of [
    ["transportOperatorAccountService.js", ["public_cover_url"]],
    ["transportCompanyService.js", ["logo_url", "cover_url"]],
    ["publicTransportCompanyService.js", ["logo_url", "cover_url"]],
    ["transportFleetService.js", ["public_operator_cover_url"]],
  ]) {
    for (const column of columns) {
      assert.match(read(file), new RegExp(`\\b${column}\\b`), `${file} ${column}`);
      assert.match(sql, new RegExp(`add column if not exists ${column} text`), column);
    }
  }
});

test("screens that wait for their person, shop or company open without one", () => {
  for (const [file, record] of [
    ["../Marketplace/people/ServiceProviderDetail.jsx", "provider"],
    ["../transport/OperatorDashboardScreen.jsx", "account"],
    ["../transport/CompanyWorkspaceScreen.jsx", "company"],
    ["../transport/FleetProfileScreen.jsx", "fleet"],
    ["../transport/PublicCompanyProfileScreen.jsx", "profile"],
  ]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    const call = source.slice(source.indexOf("useProfilePictures({"));
    const read = call.slice(0, call.indexOf("onSave:") > 0 ? call.indexOf("onSave:") : call.indexOf("});"));
    assert.match(read, new RegExp(`\\b${record}\\?\\.`), file);
    assert.doesNotMatch(read.slice(0, read.indexOf("});") > 0 ? read.indexOf("});") : undefined), new RegExp(`\\b${record}\\.`), file);
  }
});
