import assert from "node:assert/strict";
import test from "node:test";

// Finger drags in overlays: lists and tab strips slide freely, the screen
// behind never moves.

class FakeElement {
  constructor({ parent = null, overflowX = "visible", overflowY = "visible", overscrollBehaviorY = "auto", ...sizes } = {}) {
    Object.assign(this, {
      parentElement: parent, overflowX, overflowY, overscrollBehaviorY,
      scrollTop: 0, scrollHeight: 0, clientHeight: 0, scrollLeft: 0, scrollWidth: 0, clientWidth: 0, style: {}, ...sizes,
    });
  }
}

const body = new FakeElement();
globalThis.Element = FakeElement;
globalThis.document = { body, documentElement: new FakeElement() };
let measured = 0;
globalThis.window = { getComputedStyle: (element) => { measured += 1; return element; } };
globalThis.CSS = { supports: () => true };

const { createTouchScrollGuard } = await import("./touchScrollGuard.js");

const overlay = () => new FakeElement({ parent: body });
const list = (parent, extra = {}) => new FakeElement({ parent, overflowY: "auto", scrollHeight: 900, clientHeight: 400, ...extra });
const strip = (parent) => new FakeElement({ parent, overflowX: "auto", overflowY: "auto", scrollWidth: 700, clientWidth: 300 });

test("a tab strip slides even when the finger starts with a hair of up or down", () => {
  const layer = overlay();
  const guard = createTouchScrollGuard(new FakeElement({ parent: strip(layer) }), layer);
  assert.equal(guard(0, 1), false, "the first tiny move never kills the drag");
  assert.equal(guard(18, 3), false);
  assert.equal(guard(60, 30), false);
});

test("an up or down drag on a header strip leaves the screen behind alone", () => {
  const layer = overlay();
  assert.equal(createTouchScrollGuard(strip(layer), layer)(2, 20), true);
});

test("a list keeps scrolling after a first move the other way", () => {
  const layer = overlay();
  const guard = createTouchScrollGuard(new FakeElement({ parent: list(layer) }), layer);
  assert.equal(guard(0, -2), false);
  assert.equal(guard(1, 30), false);
});

test("a list handles its own ends; its first drag past the end is still stopped", () => {
  const layer = overlay();
  const node = list(layer);
  assert.equal(createTouchScrollGuard(node, layer)(0, -20), true, "at the top, pulled down");
  assert.equal(node.style.overscrollBehaviorY, "contain");
  node.overscrollBehaviorY = "contain";
  assert.equal(createTouchScrollGuard(node, layer)(0, -20), false, "from then on the phone bounces the list itself");
});

test("a list inside a longer one hands over to it at its end", () => {
  const layer = overlay();
  const outer = list(layer);
  const inner = list(outer, { scrollTop: 500 });
  assert.equal(createTouchScrollGuard(inner, layer)(0, 20), false);
  assert.equal(inner.style.overscrollBehaviorY, undefined);
  assert.equal(outer.style.overscrollBehaviorY, "contain");
});

test("nothing to scroll in the overlay: the drag is cancelled", () => {
  const layer = overlay();
  assert.equal(createTouchScrollGuard(layer, layer)(0, 1), true);
});

test("the layout is measured once per drag, not on every move", () => {
  const layer = overlay();
  const guard = createTouchScrollGuard(new FakeElement({ parent: list(layer) }), layer);
  const before = measured;
  for (let y = 1; y < 60; y += 1) guard(0, y);
  assert.equal(measured, before);
});
