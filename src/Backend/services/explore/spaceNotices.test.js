import assert from "node:assert/strict";
import test from "node:test";

import { newSpaceNews, spaceNewsBesides, spacesWithNews } from "./spaceNoticesModel.js";

const farm = { spaceId: "farm", displayName: "Farm" };
const shop = { spaceId: "shop", displayName: "Shop" };
const activity = {
  farm: { total: 2, messages: 1, latestAt: "2026-12-31T10:00:00Z" },
  shop: { total: 1, messages: 0, latestAt: "2026-12-31T11:00:00Z" },
};
const names = (items) => items.map(({ space }) => space.spaceId);

test("news of the Space being used, or of one not joined yet, is not shown", () => {
  assert.deepEqual(names(spacesWithNews([farm, shop], activity)), ["shop", "farm"]);
  assert.deepEqual(names(spacesWithNews([farm, shop], activity, "farm")), ["shop"]);
  assert.deepEqual(names(spacesWithNews([{ ...farm, membershipStatus: "pending" }], activity)), []);
  assert.deepEqual(names(spacesWithNews([farm], { farm: { total: 0 } })), []);
});

test("news is announced once, and again only for something newer", () => {
  const first = newSpaceNews([farm, shop], activity, "farm", {});
  assert.deepEqual(names(first.news), ["shop"]);
  // The Space in use counts as told, so leaving it announces nothing old.
  const second = newSpaceNews([farm, shop], activity, "", first.announced);
  assert.deepEqual(names(second.news), []);
  assert.equal(second.announced, first.announced);
  const later = { ...activity, farm: { ...activity.farm, latestAt: "2026-12-31T12:00:00Z" } };
  assert.deepEqual(names(newSpaceNews([farm, shop], later, "", second.announced).news), ["farm"]);
});

test("the bell counts a Space once, and not what it already counts as an own notice", () => {
  const news = spacesWithNews([farm, shop], activity);
  assert.equal(spaceNewsBesides(news, [], 0), 2);
  assert.equal(spaceNewsBesides(news, [{ recipient_space_id: "shop" }], 0), 1);
  assert.equal(spaceNewsBesides(news, [], Date.parse("2026-12-31T10:30:00Z")), 1);
});
