import assert from "node:assert/strict";
import test from "node:test";

import { toastAnchor, toastShift } from "./toastPath.js";

const view = { width: 390, height: 844, safeTop: 47, rtl: false };
const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });

test("a toast leaves from the menu and ends in the bell when they are on screen", () => {
  assert.deepEqual(toastAnchor("menu", [rect(12, 52, 44, 44)], view), { x: 34, y: 74 });
  assert.deepEqual(toastAnchor("bell", [rect(334, 52, 44, 44)], view), { x: 356, y: 74 });
});

test("with no menu or bell on screen it uses their corners", () => {
  const hidden = [rect(12, -90, 44, 44), rect(0, 0, 0, 0)];
  assert.deepEqual(toastAnchor("menu", hidden, view), { x: 34, y: 81 });
  assert.deepEqual(toastAnchor("bell", [], view), { x: 356, y: 81 });
});

test("a menu button on the right (UrMall) is not where a toast comes from", () => {
  assert.deepEqual(toastAnchor("menu", [rect(314, 52, 44, 44)], view), { x: 34, y: 81 });
});

test("the corners change sides in a right-to-left language", () => {
  assert.equal(toastAnchor("menu", [], { ...view, rtl: true }).x, 356);
  assert.equal(toastAnchor("bell", [], { ...view, rtl: true }).x, 34);
});

test("it shoots out to the right and lands to the right", () => {
  const card = { left: 16, top: 59, width: 358, height: 70 };
  assert.ok(toastShift(card, { x: 34, y: 74 }).x < 0);
  assert.ok(toastShift(card, { x: 356, y: 74 }).x > 0);
  assert.ok(toastShift(card, { x: 34, y: 74 }).scale <= 0.2);
});
