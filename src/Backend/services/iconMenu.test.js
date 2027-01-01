import assert from "node:assert/strict";
import test from "node:test";

import { ICON_MENU } from "../../i18n/iconMenu.js";
import { ICON_MENU_ROUTES, iconMenuItems } from "./iconMenu.js";
import { pushTapRoute } from "./nativePushLogic.js";
import { ACTIVE_BUSINESS_PREFIX, OPERATOR_ACCOUNT_KEY, savedOperator, savedSeller } from "./savedRoles.js";

test("the menu follows the person: four at most, none signed out", () => {
  assert.deepEqual(iconMenuItems(), []);
  assert.deepEqual(iconMenuItems({ signedIn: false, operator: true, seller: true }), []);
  assert.deepEqual(iconMenuItems({ signedIn: true }), ["messages", "book", "search", "post"]);
  assert.deepEqual(iconMenuItems({ signedIn: true, operator: true }), ["messages", "requests", "search", "post"]);
  assert.deepEqual(iconMenuItems({ signedIn: true, seller: true }), ["messages", "book", "orders", "post"]);
  assert.deepEqual(iconMenuItems({ signedIn: true, operator: true, seller: true }), ["messages", "requests", "orders", "post"]);
});

test("every choice opens a real screen and has short words in every language", () => {
  assert.equal(Object.keys(ICON_MENU).length, 15);
  for (const [id, route] of Object.entries(ICON_MENU_ROUTES)) {
    assert.equal(pushTapRoute(route).fallback, false, route);
    assert.equal(pushTapRoute(route).route, route);
    for (const [locale, words] of Object.entries(ICON_MENU)) {
      assert.ok(words[id] && words[id].length <= 25, `${locale}.${id}`);
    }
  }
  for (const words of Object.values(ICON_MENU)) assert.deepEqual(Object.keys(words), Object.keys(ICON_MENU_ROUTES));
});

test("roles come from what the phone keeps, for the signed-in person only", () => {
  const kept = new Map();
  globalThis.localStorage = { getItem: (key) => kept.get(key) ?? null };
  assert.equal(savedOperator("u1"), false);
  assert.equal(savedSeller("u1"), false);
  kept.set(OPERATOR_ACCOUNT_KEY, JSON.stringify({ id: "op1", userId: "u1" }));
  kept.set(`${ACTIVE_BUSINESS_PREFIX}.u1`, "b1");
  assert.equal(savedOperator("u1"), true);
  assert.equal(savedSeller("u1"), true);
  assert.equal(savedOperator("u2"), false, "another account on this phone");
  assert.equal(savedSeller("u2"), false);
  assert.equal(savedOperator(""), false);
  kept.set(OPERATOR_ACCOUNT_KEY, "{broken");
  assert.equal(savedOperator("u1"), false);
});
