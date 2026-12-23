import assert from "node:assert/strict";
import test from "node:test";

import { profileSwitchState, switchableSpaces } from "./profileSwitchModel.js";

const shop = { spaceId: "shop", membershipStatus: "active" };
const club = { spaceId: "club", membershipStatus: "active" };
const invited = { spaceId: "invited", membershipStatus: "pending" };

test("no Space, or only an invitation: no button", () => {
  assert.equal(profileSwitchState({ spaces: [] }), null);
  assert.equal(profileSwitchState({ spaces: [invited] }), null);
  assert.deepEqual(switchableSpaces([shop, invited]), [shop]);
});

test("one Space: one tap there, one tap back, no list", () => {
  const there = profileSwitchState({ spaces: [shop, invited] });
  assert.equal(there.target, shop);
  assert.equal(there.showList, false);
  const back = profileSwitchState({ spaces: [shop], activeSpaceId: "shop" });
  assert.equal(back.target, null);
  assert.equal(back.showList, false);
});

test("several Spaces: a list, and the button leads to the one used last", () => {
  assert.equal(profileSwitchState({ spaces: [shop, club] }).target, shop);
  const state = profileSwitchState({ spaces: [shop, club], lastSpaceId: "club" });
  assert.equal(state.target, club);
  assert.equal(state.showList, true);
  // A Space left since then is not offered.
  assert.equal(profileSwitchState({ spaces: [shop, club], lastSpaceId: "gone" }).target, shop);
});

test("the arrow says when another Space has something new", () => {
  const spaces = [shop, club];
  assert.equal(profileSwitchState({ spaces, activity: { club: { total: 2 } } }).othersWaiting, true);
  assert.equal(profileSwitchState({ spaces, activity: { shop: { total: 2 } } }).othersWaiting, false);
  assert.equal(profileSwitchState({ spaces, activeSpaceId: "shop", activity: { shop: { total: 2 } } }).othersWaiting, false);
  assert.equal(profileSwitchState({ spaces, activeSpaceId: "shop", activity: { club: { total: 1 } } }).othersWaiting, true);
});
