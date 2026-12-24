import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";

import { dropletMotion, glassKind, installGlassPress, liquidGrowth, pressMotion, releaseMotion } from "./glassPress.js";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";

afterEach(() => {
  delete globalThis.document;
  delete globalThis.getComputedStyle;
  delete globalThis.matchMedia;
  mock.timers.reset();
});

test("iPhones and iPads get liquid glass; Android and computers get solid glass", () => {
  assert.equal(glassKind("ios"), "liquid");
  assert.equal(glassKind("android", { userAgent: IPHONE }), "solid");
  assert.equal(glassKind("web", { userAgent: IPHONE }), "liquid");
  assert.equal(glassKind("web", { userAgent: MAC, maxTouchPoints: 5 }), "liquid");
  assert.equal(glassKind("web", { userAgent: MAC, maxTouchPoints: 0 }), "solid");
});

test("a wide button swells by the same few pixels as a small one", () => {
  assert.ok(liquidGrowth(44) * 44 <= 9);
  assert.ok(Math.abs(liquidGrowth(300) * 300 - 9) < 0.001);
});

test("every motion ends at rest", () => {
  for (const kind of ["liquid", "solid"]) {
    assert.equal(releaseMotion(kind, { width: 44, height: 44 }, "1.05 1.05").keyframes.at(-1).scale, "1 1");
  }
  assert.match(dropletMotion("0px", "50px", "100px").keyframes.at(-1).transform, /100px, 0, 0\) scale\(1, 1\)$/);
});

test("letting go starts from where the press had got to", () => {
  assert.equal(releaseMotion("liquid", { width: 44, height: 44 }, "1.05 1.04").keyframes[0].scale, "1.05 1.04");
  assert.equal(releaseMotion("solid", { width: 44, height: 44 }, "none").keyframes[0].scale, "1 1");
});

test("liquid swells when pressed and solid dips", () => {
  assert.ok(Number.parseFloat(pressMotion("liquid", { width: 44, height: 44 }).keyframes[1].scale) > 1);
  assert.ok(Number.parseFloat(pressMotion("solid", { width: 44, height: 44 }).keyframes[1].scale) < 1);
});

function fakeScreen({ still = false, disabled = false } = {}) {
  const listeners = {};
  const animations = [];
  const button = {
    dataset: {},
    disabled,
    offsetWidth: 44,
    offsetHeight: 44,
    style: { setProperty() {} },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    animate(keyframes) {
      const animation = { keyframes, cancelled: false, cancel() { this.cancelled = true; } };
      animations.push(animation);
      return animation;
    },
  };
  const root = {
    documentElement: { dataset: { ktGlass: "liquid" } },
    addEventListener: (type, handler) => { listeners[type] = handler; },
    removeEventListener: (type) => { delete listeners[type]; },
  };
  globalThis.document = root;
  globalThis.getComputedStyle = () => ({ scale: "1.1 1.1" });
  globalThis.matchMedia = () => ({ matches: still });
  const target = { closest: () => button };
  const send = (type, pointerId = 1) => listeners[type]({ target, pointerId, isPrimary: true, button: 0, clientX: 5, clientY: 5 });
  return { animations, button, listeners, remove: installGlassPress(root), send };
}

test("a quick tap finishes its swell; a held button settles straight away", () => {
  const size = { width: 44, height: 44 };
  const full = pressMotion("liquid", size).keyframes[1].scale;
  assert.equal(releaseMotion("liquid", size, "1.02 1.02").keyframes[1].scale, full);
  assert.ok(Number.parseFloat(releaseMotion("liquid", size, full).keyframes[1].scale) < 1);
});

test("a quick tap stays lit for the whole bloom, and a new press is not cut short by it", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { button, send } = fakeScreen();
  send("pointerdown");
  mock.timers.tick(60);
  send("pointerup");
  assert.equal(button.dataset.glassPressed, "", "still lit just after a quick tap");
  mock.timers.tick(10);
  send("pointerdown");
  mock.timers.tick(150);
  assert.equal(button.dataset.glassPressed, "", "the first tap's timer does not end the second press");
  mock.timers.tick(100);
  send("pointerup");
  assert.equal(button.dataset.glassPressed, undefined, "a longer press fades as soon as the finger lifts");
});

test("a press holds the swell until the finger lifts, then settles", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { animations, button, send } = fakeScreen();
  send("pointerdown");
  assert.equal(button.dataset.glassPressed, "");
  assert.equal(animations.length, 1);
  mock.timers.tick(400);
  send("pointerup", 2);
  assert.equal(animations.length, 1, "another finger does not let go of it");
  send("pointerup");
  assert.equal(button.dataset.glassPressed, undefined);
  assert.equal(animations[0].cancelled, true);
  assert.ok(animations[1].keyframes.length > 3);
});

// The user's words: "respond faster... the buttons look slow".
test("a press answers at once and is over in under half a second", () => {
  const size = { width: 44, height: 44 };
  for (const kind of ["liquid", "solid"]) {
    assert.ok(pressMotion(kind, size).options.duration <= 120);
    assert.ok(releaseMotion(kind, size).options.duration <= 450);
  }
  assert.ok(dropletMotion("0px", "50px", "100px").options.duration <= 400);
});

test("a press that becomes a scroll goes back without the bloom", () => {
  const { animations, send } = fakeScreen();
  send("pointerdown");
  send("pointercancel");
  assert.equal(animations[1].keyframes.length, 3);
});

test("with reduced motion the button lights up but does not move", () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { animations, button, send } = fakeScreen({ still: true });
  send("pointerdown");
  assert.equal(button.dataset.glassPressed, "");
  mock.timers.tick(400);
  send("pointerup");
  assert.equal(button.dataset.glassPressed, undefined);
  assert.equal(animations.length, 0);
});

test("a disabled button does nothing, and uninstalling removes every listener", () => {
  const { animations, listeners, remove, send } = fakeScreen({ disabled: true });
  send("pointerdown");
  assert.equal(animations.length, 0);
  remove();
  assert.deepEqual(Object.keys(listeners), []);
});
