import test from "node:test";
import assert from "node:assert/strict";
import { growingFieldHeight, isAtEnd } from "./growingFieldSize.js";

const box = { lineHeight: 20, padding: 24, border: 2, minHeight: 44 };

test("an empty or one-line message keeps the one-line box", () => {
  assert.deepEqual(growingFieldHeight({ ...box, contentHeight: 0 }), { height: 46, scrolls: false });
  assert.deepEqual(growingFieldHeight({ ...box, contentHeight: 44 }), { height: 46, scrolls: false });
});

test("the box grows a line at a time", () => {
  assert.equal(growingFieldHeight({ ...box, contentHeight: 64 }).height, 66);
  assert.equal(growingFieldHeight({ ...box, contentHeight: 84 }).height, 86);
});

test("past five lines the box stops growing and the text scrolls inside", () => {
  assert.deepEqual(growingFieldHeight({ ...box, contentHeight: 124 }), { height: 126, scrolls: false });
  assert.deepEqual(growingFieldHeight({ ...box, contentHeight: 400 }), { height: 126, scrolls: true });
});

test("a taller minimum height wins for one line", () => {
  assert.equal(growingFieldHeight({ lineHeight: 20, padding: 16, border: 2, minHeight: 40, contentHeight: 36 }).height, 40);
});

test("the newest message counts as in view within a small slack", () => {
  assert.equal(isAtEnd({ scrollTop: 580, clientHeight: 400, scrollHeight: 1000 }), true);
  assert.equal(isAtEnd({ scrollTop: 300, clientHeight: 400, scrollHeight: 1000 }), false);
});
