import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { KNOB_RADIUS_PX, fractionAt, holdsKnob, knobX, readFinger } from "./voiceSlider.js";

const box = { left: 100, width: 216 };

test("the handle sits under the finger, from one end of the bars to the other", () => {
  for (const fraction of [0, 0.25, 0.5, 1]) assert.ok(Math.abs(fractionAt(knobX(fraction, box), box) - fraction) < 1e-9);
  assert.equal(knobX(0, box), 100 + KNOB_RADIUS_PX);
  assert.equal(knobX(1, box), 316 - KNOB_RADIUS_PX);
});

test("a finger past either end stays at the start or the end", () => {
  assert.equal(fractionAt(-50, box), 0);
  assert.equal(fractionAt(900, box), 1);
  assert.equal(fractionAt(50, { left: 0, width: 0 }), 0);
});

test("sideways slides, up or down scrolls, resting does neither", () => {
  assert.equal(readFinger(3, 2), "");
  assert.equal(readFinger(-9, 4), "slide");
  assert.equal(readFinger(9, -4), "slide");
  assert.equal(readFinger(4, 9), "scroll");
  assert.equal(readFinger(7, 7), "scroll");
});

test("the handle is easy to take hold of", () => {
  assert.equal(holdsKnob(knobX(0.5, box) + 20, 0.5, box), true);
  assert.equal(holdsKnob(knobX(0.5, box) + 60, 0.5, box), false);
});

// Sliding a chat's voice note to the left also pulled the message to reply.
test("the reply swipe leaves the voice slider alone", () => {
  const swipe = readFileSync(new URL("../messageActions/SwipeToReply.jsx", import.meta.url), "utf8");
  const face = readFileSync(new URL("./VoiceNotePlayer.jsx", import.meta.url), "utf8");
  assert.match(swipe, /closest\?\.\("\[role='slider'\]"\)/);
  assert.match(face, /role="slider"/);
});
